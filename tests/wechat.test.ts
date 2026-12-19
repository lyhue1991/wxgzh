import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import sharp from 'sharp';

import { canRedirectHome, getTempConfigDir, useTempHome } from './helpers';

const { http } = vi.hoisted(() => ({ http: { get: vi.fn(), post: vi.fn() } }));

vi.mock('axios', () => ({ default: { create: () => http } }));
// 读取系统钥匙串是与这里无关的平台相关操作
vi.mock('../src/utils/tls', () => ({ getHttpsAgent: () => undefined }));

useTempHome();

type WechatModule = typeof import('../src/core/wechat');

const APPID = 'wx-appid';
const TOKEN_RESPONSE = { data: { access_token: 'TOKEN_A', expires_in: 7200 } };

let WechatClient: WechatModule['WechatClient'];
let client: InstanceType<WechatModule['WechatClient']>;
let tempDir: string;

function getTokenCachePath(): string {
  return path.join(getTempConfigDir(), `token.${APPID}.json`);
}

async function createImage(fileName: string): Promise<string> {
  const filePath = path.join(tempDir, fileName);
  await writeFile(filePath, Buffer.from([0xff, 0xd8, 0xff, 0xd9]));
  return filePath;
}

beforeEach(async () => {
  tempDir = await mkdtemp(path.join(os.tmpdir(), 'wxgzh-wechat-'));
  vi.resetModules();
  ({ WechatClient } = await import('../src/core/wechat'));
  client = new WechatClient({ appid: APPID, appsecret: 'appsecret' });
  http.get.mockReset();
  http.post.mockReset();
});

afterEach(async () => {
  await rm(tempDir, { recursive: true, force: true });
});

describe.skipIf(!canRedirectHome)('WechatClient', () => {
  it('获取 access_token 时带上账号凭据，并把 token 缓存到用户配置目录', async () => {
    http.get.mockResolvedValue(TOKEN_RESPONSE);

    expect(await client.getAccessToken()).toBe('TOKEN_A');
    expect(http.get).toHaveBeenCalledTimes(1);
    expect(http.get).toHaveBeenCalledWith('https://api.weixin.qq.com/cgi-bin/token', {
      params: { grant_type: 'client_credential', appid: APPID, secret: 'appsecret' }
    });

    expect(JSON.parse(await readFile(getTokenCachePath(), 'utf8')).access_token).toBe('TOKEN_A');
    // 缓存的是 access_token，文件只允许当前用户读写
    expect(((await stat(getTokenCachePath())).mode & 0o777).toString(8)).toBe('600');
  });

  it('缓存未过期时复用，不重复请求', async () => {
    http.get.mockResolvedValue(TOKEN_RESPONSE);

    await client.getAccessToken();
    await client.getAccessToken();

    expect(http.get).toHaveBeenCalledTimes(1);
  });

  it('缓存过期后重新请求并覆盖缓存', async () => {
    await mkdir(getTempConfigDir(), { recursive: true });
    await writeFile(getTokenCachePath(), JSON.stringify({ access_token: 'STALE_TOKEN', expires_at: Date.now() - 1000 }), 'utf8');
    http.get.mockResolvedValue(TOKEN_RESPONSE);

    expect(await client.getAccessToken()).toBe('TOKEN_A');
    expect(JSON.parse(await readFile(getTokenCachePath(), 'utf8')).access_token).toBe('TOKEN_A');
  });

  it('forceRefresh 时忽略缓存', async () => {
    http.get.mockResolvedValue(TOKEN_RESPONSE);

    await client.getAccessToken();
    await client.getAccessToken(true);

    expect(http.get).toHaveBeenCalledTimes(2);
  });

  it('微信返回错误码时抛出带错误信息的异常', async () => {
    http.get.mockResolvedValue({ data: { errcode: 40013, errmsg: 'invalid appid' } });

    await expect(client.getAccessToken()).rejects.toThrow('微信接口调用失败: invalid appid (40013)');
  });

  describe('上传素材', () => {
    beforeEach(() => {
      http.get.mockResolvedValue(TOKEN_RESPONSE);
    });

    it('uploadArticleImage 上传本地图片，并返回去掉查询参数的地址', async () => {
      http.post.mockResolvedValue({ data: { url: 'https://mmbiz.qpic.cn/uploaded?wx_fmt=jpeg&from=appmsg' } });

      expect(await client.uploadArticleImage(await createImage('pic.jpg'))).toBe('https://mmbiz.qpic.cn/uploaded');
      expect(http.post).toHaveBeenCalledWith('https://api.weixin.qq.com/cgi-bin/media/uploadimg', expect.anything(), {
        params: { access_token: 'TOKEN_A' },
        headers: expect.anything()
      });
    });

    it('uploadArticleImage 上传远程图片时先下载再上传', async () => {
      http.get
        .mockResolvedValueOnce(TOKEN_RESPONSE)
        .mockResolvedValueOnce({ data: Buffer.from('image'), headers: { 'content-type': 'image/png' } });
      http.post.mockResolvedValue({ data: { url: 'https://mmbiz.qpic.cn/uploaded' } });

      await client.uploadArticleImage('https://example.com/pic.png');

      expect(http.get).toHaveBeenLastCalledWith('https://example.com/pic.png', { responseType: 'arraybuffer' });
    });

    it('uploadCoverImage 以 thumb 类型上传永久素材并返回 media_id', async () => {
      http.post.mockResolvedValue({ data: { media_id: 'MEDIA_ID', url: 'https://mmbiz.qpic.cn/cover?wx_fmt=jpeg' } });

      expect(await client.uploadCoverImage(await createImage('cover.jpg'))).toEqual({
        mediaId: 'MEDIA_ID',
        url: 'https://mmbiz.qpic.cn/cover'
      });
      expect(http.post).toHaveBeenCalledWith('https://api.weixin.qq.com/cgi-bin/material/add_material', expect.anything(), {
        params: { access_token: 'TOKEN_A', type: 'thumb' },
        headers: expect.anything()
      });
    });

    it('uploadImageMaterial 以 image 类型上传永久图片素材并返回 media_id', async () => {
      http.post.mockResolvedValue({ data: { media_id: 'IMG_MEDIA_ID', url: 'https://mmbiz.qpic.cn/pic?wx_fmt=jpeg' } });

      expect(await client.uploadImageMaterial(await createImage('pic.jpg'))).toEqual({
        mediaId: 'IMG_MEDIA_ID',
        url: 'https://mmbiz.qpic.cn/pic'
      });
      expect(http.post).toHaveBeenCalledWith('https://api.weixin.qq.com/cgi-bin/material/add_material', expect.anything(), {
        params: { access_token: 'TOKEN_A', type: 'image' },
        headers: expect.anything()
      });
    });

    it('uploadImageMaterial 遇到 WebP 图片时自动转换为 PNG 再上传', async () => {
      const webpPath = path.join(tempDir, 'photo.webp');
      const webpBuffer = await sharp({
        create: {
          width: 4,
          height: 4,
          channels: 3,
          background: { r: 255, g: 0, b: 0 }
        }
      }).webp().toBuffer();
      await writeFile(webpPath, webpBuffer);
      http.post.mockResolvedValue({ data: { media_id: 'WEBP_MEDIA_ID' } });

      expect(await client.uploadImageMaterial(webpPath)).toEqual({
        mediaId: 'WEBP_MEDIA_ID',
        url: undefined
      });

      const uploadedForm = http.post.mock.calls[0]?.[1] as { getBuffer: () => Buffer };
      const rawMultipart = uploadedForm.getBuffer().toString('latin1');
      expect(rawMultipart).toContain('filename="photo.png"');
      expect(rawMultipart).toContain('Content-Type: image/png');
    });

    it('接口返回错误码时抛出微信的错误信息，缺少 errmsg 时使用兜底说明', async () => {
      const image = await createImage('pic.jpg');

      http.post.mockResolvedValue({ data: { errcode: 45009, errmsg: 'api freq out of limit' } });
      await expect(client.uploadArticleImage(image)).rejects.toThrow('微信接口调用失败: api freq out of limit (45009)');

      http.post.mockResolvedValue({ data: { errcode: 40001 } });
      await expect(client.uploadArticleImage(image)).rejects.toThrow('微信接口调用失败: 上传正文图片失败 (40001)');
    });

    it('接口没有返回必要字段时报错', async () => {
      const image = await createImage('pic.jpg');

      http.post.mockResolvedValue({ data: {} });
      await expect(client.uploadArticleImage(image)).rejects.toThrow('微信未返回正文图片地址');
      await expect(client.uploadCoverImage(image)).rejects.toThrow('微信未返回封面 media_id');
      await expect(client.uploadImageMaterial(image)).rejects.toThrow('微信未返回图片 media_id');
    });
  });

  it('createDraft 按微信接口的格式组装文章', async () => {
    http.get.mockResolvedValue(TOKEN_RESPONSE);
    http.post.mockResolvedValue({ data: { media_id: 'DRAFT_ID' } });

    const result = await client.createDraft({
      title: '文章标题',
      author: '作者',
      digest: '摘要',
      content: '<p>正文</p>',
      thumbMediaId: 'THUMB_ID',
      enableComment: true
    });

    expect(result).toEqual({ media_id: 'DRAFT_ID' });
    expect(http.post).toHaveBeenCalledWith(
      'https://api.weixin.qq.com/cgi-bin/draft/add',
      {
        articles: [
          {
            title: '文章标题',
            author: '作者',
            digest: '摘要',
            content: '<p>正文</p>',
            thumb_media_id: 'THUMB_ID',
            need_open_comment: 1,
            only_fans_can_comment: 0
          }
        ]
      },
      {
        params: { access_token: 'TOKEN_A' },
        headers: { 'Content-Type': 'application/json; charset=utf-8' }
      }
    );
  });

  it('createDraft 关闭评论时 need_open_comment 为 0', async () => {
    http.get.mockResolvedValue(TOKEN_RESPONSE);
    http.post.mockResolvedValue({ data: { media_id: 'DRAFT_ID' } });

    await client.createDraft({
      title: '文章标题',
      author: '作者',
      digest: '摘要',
      content: '<p>正文</p>',
      thumbMediaId: 'THUMB_ID',
      enableComment: false
    });

    const requestBody = http.post.mock.calls[0]?.[1] as { articles: Array<{ need_open_comment: number }> };
    expect(requestBody.articles[0]?.need_open_comment).toBe(0);
  });

  it('createDraft 支持以 newspic 模式创建贴图草稿', async () => {
    http.get.mockResolvedValue(TOKEN_RESPONSE);
    http.post.mockResolvedValue({ data: { media_id: 'NEWSPIC_DRAFT_ID' } });

    const result = await client.createDraft({
      articleType: 'newspic',
      title: '周末随手拍',
      author: '作者',
      content: '第一段\n\n第二段',
      imageMediaIds: ['IMG_1', 'IMG_2'],
      enableComment: true
    });

    expect(result).toEqual({ media_id: 'NEWSPIC_DRAFT_ID' });
    expect(http.post).toHaveBeenCalledWith(
      'https://api.weixin.qq.com/cgi-bin/draft/add',
      {
        articles: [
          {
            article_type: 'newspic',
            title: '周末随手拍',
            author: '作者',
            content: '第一段\n\n第二段',
            need_open_comment: 1,
            only_fans_can_comment: 0,
            image_info: {
              image_list: [
                { image_media_id: 'IMG_1' },
                { image_media_id: 'IMG_2' }
              ]
            }
          }
        ]
      },
      {
        params: { access_token: 'TOKEN_A' },
        headers: { 'Content-Type': 'application/json; charset=utf-8' }
      }
    );
  });

  it('createDraft 的 newspic 模式校验图片数量边界', async () => {
    http.get.mockResolvedValue(TOKEN_RESPONSE);

    await expect(
      client.createDraft({
        articleType: 'newspic',
        title: '空图',
        content: '正文',
        imageMediaIds: [],
        enableComment: true
      })
    ).rejects.toThrow('贴图至少需要 1 张图片');

    await expect(
      client.createDraft({
        articleType: 'newspic',
        title: '超多图',
        content: '正文',
        imageMediaIds: Array.from({ length: 21 }, (_, idx) => `IMG_${idx}`),
        enableComment: true
      })
    ).rejects.toThrow('贴图最多支持 20 张图片，当前为 21 张');
  });

  it('updateDraft 按 media_id 原地更新普通文章草稿', async () => {
    http.get.mockResolvedValue(TOKEN_RESPONSE);
    http.post.mockResolvedValue({ data: { errcode: 0, errmsg: 'ok' } });

    const result = await client.updateDraft('  DRAFT_ID  ', {
      title: '更新后的标题',
      author: '作者',
      digest: '更新后的摘要',
      content: '<p>更新后的正文</p>',
      thumbMediaId: 'NEW_THUMB_ID',
      enableComment: true
    });

    expect(result).toEqual({ errcode: 0, errmsg: 'ok' });
    expect(http.post).toHaveBeenCalledTimes(1);
    expect(http.post).toHaveBeenCalledWith(
      'https://api.weixin.qq.com/cgi-bin/draft/update',
      {
        media_id: 'DRAFT_ID',
        index: 0,
        articles: {
          title: '更新后的标题',
          author: '作者',
          digest: '更新后的摘要',
          content: '<p>更新后的正文</p>',
          thumb_media_id: 'NEW_THUMB_ID',
          need_open_comment: 1,
          only_fans_can_comment: 0
        }
      },
      {
        params: { access_token: 'TOKEN_A' },
        headers: { 'Content-Type': 'application/json; charset=utf-8' }
      }
    );
  });

  it('updateDraft 支持更新 newspic 贴图草稿', async () => {
    http.get.mockResolvedValue(TOKEN_RESPONSE);
    http.post.mockResolvedValue({ data: { errcode: 0, errmsg: 'ok' } });

    await client.updateDraft('NEWSPIC_DRAFT_ID', {
      articleType: 'newspic',
      title: '更新后的贴图',
      author: '作者',
      content: '更新后的正文',
      imageMediaIds: ['IMG_1', 'IMG_2'],
      enableComment: false
    });

    expect(http.post).toHaveBeenCalledWith(
      'https://api.weixin.qq.com/cgi-bin/draft/update',
      {
        media_id: 'NEWSPIC_DRAFT_ID',
        index: 0,
        articles: {
          article_type: 'newspic',
          title: '更新后的贴图',
          author: '作者',
          content: '更新后的正文',
          need_open_comment: 0,
          only_fans_can_comment: 0,
          image_info: {
            image_list: [
              { image_media_id: 'IMG_1' },
              { image_media_id: 'IMG_2' }
            ]
          }
        }
      },
      {
        params: { access_token: 'TOKEN_A' },
        headers: { 'Content-Type': 'application/json; charset=utf-8' }
      }
    );
  });

  it('updateDraft 缺少 media_id 时直接报错，不请求微信接口', async () => {
    await expect(
      client.updateDraft('   ', {
        title: '标题',
        author: '作者',
        digest: '摘要',
        content: '<p>正文</p>',
        thumbMediaId: 'THUMB_ID',
        enableComment: true
      })
    ).rejects.toThrow('缺少草稿 media_id');

    expect(http.get).not.toHaveBeenCalled();
    expect(http.post).not.toHaveBeenCalled();
  });

  it('updateDraft 在微信返回错误码时抛出带上下文和错误信息的异常', async () => {
    http.get.mockResolvedValue(TOKEN_RESPONSE);
    http.post.mockResolvedValue({ data: { errcode: 40007, errmsg: 'invalid media_id' } });

    await expect(
      client.updateDraft('BAD_ID', {
        title: '标题',
        author: '作者',
        digest: '摘要',
        content: '<p>正文</p>',
        thumbMediaId: 'THUMB_ID',
        enableComment: true
      })
    ).rejects.toThrow('微信接口调用失败: invalid media_id (40007)');
  });
});
