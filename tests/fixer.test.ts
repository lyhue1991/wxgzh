import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import * as cheerio from 'cheerio';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { fixHtmlFile } from '../src/core/fixer';
import type { WechatClient } from '../src/core/wechat';

let tempDir: string;

beforeEach(async () => {
  tempDir = await mkdtemp(path.join(os.tmpdir(), 'wxgzh-fixer-'));
});

afterEach(async () => {
  await rm(tempDir, { recursive: true, force: true });
});

async function fixHtml(body: string, options: Parameters<typeof fixHtmlFile>[1], sourceDir?: string): Promise<{
  html: string;
  result: Awaited<ReturnType<typeof fixHtmlFile>>;
}> {
  const articlePath = path.join(tempDir, 'article.html');
  const sourceDirMeta = sourceDir ? `<meta name="wxgzh:sourceDir" content="${sourceDir}">` : '';
  await writeFile(articlePath, `<html><head>${sourceDirMeta}</head><body>${body}</body></html>`, 'utf8');

  const result = await fixHtmlFile(articlePath, options);
  return { html: await readFile(articlePath, 'utf8'), result };
}

describe('fixHtmlFile', () => {
  it('移除 script 与 iframe，并给图片补上内联样式', async () => {
    const { html } = await fixHtml('<script>alert(1)</script><iframe src="https://example.com"></iframe><p>正文</p><img src="./a.jpg">', {
      upload: false
    });
    const $ = cheerio.load(html);

    expect($('script, iframe')).toHaveLength(0);
    expect($('p').text()).toBe('正文');
    expect($('img').attr('style')).toContain('display:block');
    expect($('img').attr('style')).toContain('max-width:100%');
  });

  it('懒加载图片以 data-src 为准并回写到 src', async () => {
    const { html, result } = await fixHtml('<img src="data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==" data-src="./real.jpg">', {
      upload: false
    });
    const $ = cheerio.load(html);

    expect($('img').attr('src')).toBe('./real.jpg');
    expect($('img').attr('data-src')).toBeUndefined();
    expect(result.imageCount).toBe(1);
    expect(result.skippedImages).toEqual([]);
  });

  it('src 与 data-src 都是空值或占位图时跳过该图片并给出提示', async () => {
    const { html, result } = await fixHtml('<img src="./ok.jpg"><img src=""><img src="data:image/gif;base64,R0lGODlhAQABAAAAACw="><img src="about:blank">', {
      upload: false
    });

    expect(result.imageCount).toBe(1);
    expect(result.skippedImages).toEqual([
      '第 2 张图片缺少可用地址（src 与 data-src 均为空或占位图），已跳过',
      '第 3 张图片缺少可用地址（src 与 data-src 均为空或占位图），已跳过',
      '第 4 张图片缺少可用地址（src 与 data-src 均为空或占位图），已跳过'
    ]);
    expect(cheerio.load(html)('img[src=""]')).toHaveLength(1);
  });

  it('不上传时可用 cdn 替换本地图片地址，远程地址保持不变', async () => {
    const { html } = await fixHtml('<img src="./图片 a.jpg"><img src="https://example.com/b.png">', {
      upload: false,
      cdn: 'https://cdn.example.com/sub/'
    });
    const $ = cheerio.load(html);

    expect($('img').first().attr('src')).toBe('https://cdn.example.com/sub/%E5%9B%BE%E7%89%87%20a.jpg');
    expect($('img').last().attr('src')).toBe('https://example.com/b.png');
  });

  describe('上传正文图片', () => {
    const WECHAT_URL = 'https://mmbiz.qpic.cn/mmbiz_png/uploaded/123?wx_fmt=png';

    function createFakeClient(): { upload: ReturnType<typeof vi.fn>; client: WechatClient } {
      const upload = vi.fn(async () => WECHAT_URL);
      return { upload, client: { uploadArticleImage: upload } as unknown as WechatClient };
    }

    it('本地的相对路径按源 Markdown 所在目录解析后上传', async () => {
      const { upload, client } = createFakeClient();
      const sourceDir = path.join(tempDir, 'source');
      const { html } = await fixHtml('<img src="./images/pic.png">', { upload: true, wechat: client }, sourceDir);
      const $ = cheerio.load(html);

      expect(upload).toHaveBeenCalledTimes(1);
      expect(upload).toHaveBeenCalledWith(path.join(sourceDir, 'images/pic.png'));
      expect($('img').attr('src')).toBe(WECHAT_URL);
      expect($('img').attr('data-original-src')).toBe('./images/pic.png');
    });

    it('没有记录源目录时，相对路径按 HTML 文件所在目录解析', async () => {
      const { upload, client } = createFakeClient();
      await fixHtml('<img src="pic.png">', { upload: true, wechat: client });

      expect(upload).toHaveBeenCalledWith(path.join(tempDir, 'pic.png'));
    });

    it('非微信图床的远程图片同样会被上传', async () => {
      const { upload, client } = createFakeClient();
      await fixHtml('<img src="https://example.com/pic.png">', { upload: true, wechat: client });

      expect(upload).toHaveBeenCalledWith('https://example.com/pic.png');
    });

    it('已经在微信图床上的图片不重复上传', async () => {
      const { upload, client } = createFakeClient();
      const { html } = await fixHtml(`<img src="${WECHAT_URL}">`, { upload: true, wechat: client });

      expect(upload).not.toHaveBeenCalled();
      expect(cheerio.load(html)('img').attr('src')).toBe(WECHAT_URL);
    });
  });
});
