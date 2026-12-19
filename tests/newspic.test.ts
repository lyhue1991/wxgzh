import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { canRedirectHome, useTempHome } from './helpers';

const { http } = vi.hoisted(() => ({ http: { get: vi.fn(), post: vi.fn() } }));

vi.mock('axios', () => ({ default: { create: () => http } }));
vi.mock('../src/utils/tls', () => ({ getHttpsAgent: () => undefined }));

useTempHome();

type NewspicModule = typeof import('../src/core/newspic');
type ConfigModule = typeof import('../src/utils/config');

let newspic: NewspicModule;
let configModule: ConfigModule;
let tempDir: string;

async function createImage(relativePath: string): Promise<string> {
  const fullPath = path.join(tempDir, relativePath);
  await mkdir(path.dirname(fullPath), { recursive: true });
  await writeFile(fullPath, Buffer.from([0xff, 0xd8, 0xff, 0xd9]));
  return fullPath;
}

beforeEach(async () => {
  tempDir = await mkdtemp(path.join(os.tmpdir(), 'wxgzh-newspic-'));
  vi.resetModules();
  [newspic, configModule] = await Promise.all([
    import('../src/core/newspic'),
    import('../src/utils/config')
  ]);
  http.get.mockReset();
  http.post.mockReset();
});

afterEach(async () => {
  await rm(tempDir, { recursive: true, force: true });
});

describe('extractNewspicFromMarkdown', () => {
  it('提取相对路径、远程与 HTML 图片，并把正文转为干净纯文本', () => {
    const body = [
      '第一段包含 **加粗**、*斜体*、`code`、snake_case_name 和 [官网](https://example.com)。',
      '',
      '![本地图](./imgs/photo%201.jpg "示例")',
      '<img data-src="https://example.com/lazy.png" src="data:image/gif;base64,R0lGODlhAQAB" />',
      '',
      '## 小节标题',
      '',
      '> 引用内容 &amp; 说明',
      '',
      '---',
      '',
      '- [x] 任务一',
      '',
      '```bash',
      '# 代码块里的注释保留',
      '![not-image](./ignored.png)',
      '```'
    ].join('\n');

    const result = newspic.extractNewspicFromMarkdown(body, '/workspace/post');

    expect(result.images).toEqual([
      path.resolve('/workspace/post', 'imgs/photo 1.jpg'),
      'https://example.com/lazy.png'
    ]);
    expect(result.content).toBe([
      '第一段包含 加粗、斜体、code、snake_case_name 和 官网。',
      '',
      '小节标题',
      '',
      '引用内容 & 说明',
      '',
      '- 任务一',
      '',
      '# 代码块里的注释保留',
      '![not-image](./ignored.png)'
    ].join('\n'));
  });
});

describe('loadImagesFromDirectory', () => {
  it('按自然顺序读取目录图片并跳过非图片和隐藏文件', async () => {
    const photosDir = path.join(tempDir, 'photos');
    await mkdir(photosDir, { recursive: true });
    await writeFile(path.join(photosDir, '10.jpg'), 'img');
    await writeFile(path.join(photosDir, '2.png'), 'img');
    await writeFile(path.join(photosDir, '1.webp'), 'img');
    await writeFile(path.join(photosDir, '.hidden.jpg'), 'img');
    await writeFile(path.join(photosDir, 'notes.txt'), 'text');

    const files = await newspic.loadImagesFromDirectory(photosDir);

    expect(files).toEqual([
      path.join(photosDir, '1.webp'),
      path.join(photosDir, '2.png'),
      path.join(photosDir, '10.jpg')
    ]);
  });

  it('目录不存在、非目录或无可用图片时报错', async () => {
    await expect(newspic.loadImagesFromDirectory(path.join(tempDir, 'missing'))).rejects.toThrow('图片目录不存在');

    const filePath = await createImage('single.jpg');
    await expect(newspic.loadImagesFromDirectory(filePath)).rejects.toThrow('指定的路径不是目录');

    const emptyDir = path.join(tempDir, 'empty');
    await mkdir(emptyDir, { recursive: true });
    await expect(newspic.loadImagesFromDirectory(emptyDir)).rejects.toThrow('图片目录中未找到支持的图片文件');
  });
});

describe.skipIf(!canRedirectHome)('prepareNewspic 与校验规则', () => {
  it('从 Markdown 提取标题、纯文本、图片与多账号配置', async () => {
    await configModule.saveAccountConfig('摄影号', {
      appid: 'wx-photo',
      appsecret: 'secret-photo',
      author: '默认摄影师',
      enableComment: false
    });

    await createImage('imgs/01.jpg');
    await createImage('imgs/02.png');
    const mdPath = path.join(tempDir, 'note.md');
    await writeFile(
      mdPath,
      [
        '---',
        'account: 摄影号',
        '---',
        '# 周末逛公园',
        '',
        '阳光很好，拍了两组胶片。',
        '',
        '![图1](./imgs/01.jpg)',
        '![图2](./imgs/02.png)'
      ].join('\n'),
      'utf8'
    );

    const prepared = await newspic.prepareNewspic({ markdownPath: mdPath });

    expect(prepared.title).toBe('周末逛公园');
    expect(prepared.author).toBe('默认摄影师');
    expect(prepared.account).toBe('摄影号');
    expect(prepared.enableComment).toBe(false);
    expect(prepared.content).toBe('阳光很好，拍了两组胶片。');
    expect(prepared.images).toEqual([
      path.join(tempDir, 'imgs/01.jpg'),
      path.join(tempDir, 'imgs/02.png')
    ]);
    expect(prepared.warnings).toEqual([]);
  });

  it('传入 --images / --image 时覆盖 Markdown 提取的图片列表', async () => {
    await createImage('md.jpg');
    const overrideImage = await createImage('override.jpg');
    const mdPath = path.join(tempDir, 'note.md');
    await writeFile(mdPath, '# 标题\n\n正文内容\n\n![原图](./md.jpg)', 'utf8');

    const prepared = await newspic.prepareNewspic({
      markdownPath: mdPath,
      images: [overrideImage]
    });

    expect(prepared.images).toEqual([overrideImage]);
  });

  it('标题、作者、正文超限时直接报错，emoji 按码点计数', async () => {
    const img = await createImage('1.jpg');

    // 32 个 emoji 正常通过
    await expect(
      newspic.prepareNewspic({
        title: '🚀'.repeat(32),
        content: '正常正文',
        images: [img]
      })
    ).resolves.toMatchObject({ title: '🚀'.repeat(32) });

    // 33 个 emoji 直接报错
    await expect(
      newspic.prepareNewspic({
        title: '🚀'.repeat(33),
        content: '正常正文',
        images: [img]
      })
    ).rejects.toThrow('贴图标题不能超过 32 个字，当前为 33 个字');

    // 1000 字正常通过，1001 字直接报错
    await expect(
      newspic.prepareNewspic({
        title: '正常标题',
        content: '文'.repeat(1000),
        images: [img]
      })
    ).resolves.toMatchObject({ content: '文'.repeat(1000) });

    await expect(
      newspic.prepareNewspic({
        title: '正常标题',
        content: '文'.repeat(1001),
        images: [img]
      })
    ).rejects.toThrow('贴图正文不能超过 1000 个字，当前为 1001 个字');

    // 作者超过 16 字直接报错
    await expect(
      newspic.prepareNewspic({
        title: '正常标题',
        author: '作'.repeat(17),
        content: '正常正文',
        images: [img]
      })
    ).rejects.toThrow('作者名不能超过 16 个字，当前为 17 个字');
  });

  it('图片数量支持最多 20 张；超过 9 张只生成 warn 提示；0 张或超过 20 张报错', async () => {
    await expect(
      newspic.prepareNewspic({
        title: '无图测试',
        content: '正文',
        images: []
      })
    ).rejects.toThrow('贴图至少需要 1 张图片');

    const tenImages = await Promise.all(
      Array.from({ length: 10 }, (_, idx) => createImage(`batch/${idx + 1}.jpg`))
    );
    const tenPrepared = await newspic.prepareNewspic({
      title: '十张图',
      content: '正文',
      images: tenImages
    });
    expect(tenPrepared.images).toHaveLength(10);
    expect(tenPrepared.warnings).toHaveLength(1);
    expect(tenPrepared.warnings[0]).toContain('超过 9 张');

    const twentyImages = await Promise.all(
      Array.from({ length: 20 }, (_, idx) => createImage(`batch20/${idx + 1}.jpg`))
    );
    const twentyPrepared = await newspic.prepareNewspic({
      title: '二十张图',
      content: '正文',
      images: twentyImages
    });
    expect(twentyPrepared.images).toHaveLength(20);
    expect(twentyPrepared.warnings).toHaveLength(1);

    const twentyOneImages = [...twentyImages, await createImage('batch20/21.jpg')];
    await expect(
      newspic.prepareNewspic({
        title: '二十一张图',
        content: '正文',
        images: twentyOneImages
      })
    ).rejects.toThrow('贴图最多支持 20 张图片，当前为 21 张');
  });

  it('本地图片不存在或误传目录时提前报错', async () => {
    await expect(
      newspic.prepareNewspic({
        title: '缺图',
        content: '正文',
        images: [path.join(tempDir, 'not-found.jpg')]
      })
    ).rejects.toThrow('贴图图片不存在');

    await expect(
      newspic.prepareNewspic({
        title: '目录误传',
        content: '正文',
        images: [tempDir]
      })
    ).rejects.toThrow('贴图图片路径不能是目录（读取目录请使用 --images）');
  });
});

describe.skipIf(!canRedirectHome)('publishNewspic', () => {
  it('dryRun 模式无需配置微信凭据即可输出预览数据', async () => {
    const img = await createImage('dry.jpg');

    const result = await newspic.publishNewspic({
      title: '干跑标题',
      content: '干跑正文',
      images: [img],
      dryRun: true
    });

    expect(result).toMatchObject({
      dryRun: true,
      articleType: 'newspic',
      title: '干跑标题',
      content: '干跑正文',
      imageCount: 1,
      images: [img],
      enableComment: true
    });
    expect(http.get).not.toHaveBeenCalled();
    expect(http.post).not.toHaveBeenCalled();
  });

  it('正式发布时上传全部图片永久素材并创建 newspic 草稿', async () => {
    await configModule.saveAccountConfig('主号', {
      appid: 'wx-main',
      appsecret: 'secret-main'
    });

    const img1 = await createImage('1.jpg');
    const img2 = await createImage('2.png');

    http.get.mockResolvedValue({ data: { access_token: 'TOKEN_1', expires_in: 7200 } });
    http.post
      .mockResolvedValueOnce({ data: { media_id: 'IMG_MEDIA_1' } })
      .mockResolvedValueOnce({ data: { media_id: 'IMG_MEDIA_2' } })
      .mockResolvedValueOnce({ data: { media_id: 'NEWSPIC_DRAFT_1' } });

    const result = await newspic.publishNewspic({
      title: '贴图标题',
      author: '作者',
      content: '贴图正文',
      images: [img1, img2],
      enableComment: true
    });

    expect(result).toEqual({ media_id: 'NEWSPIC_DRAFT_1' });
    expect(http.post).toHaveBeenCalledTimes(3);
    expect(http.post).toHaveBeenNthCalledWith(
      1,
      'https://api.weixin.qq.com/cgi-bin/material/add_material',
      expect.anything(),
      { params: { access_token: 'TOKEN_1', type: 'image' }, headers: expect.anything() }
    );
    expect(http.post).toHaveBeenNthCalledWith(
      2,
      'https://api.weixin.qq.com/cgi-bin/material/add_material',
      expect.anything(),
      { params: { access_token: 'TOKEN_1', type: 'image' }, headers: expect.anything() }
    );
    expect(http.post).toHaveBeenNthCalledWith(
      3,
      'https://api.weixin.qq.com/cgi-bin/draft/add',
      {
        articles: [
          {
            article_type: 'newspic',
            title: '贴图标题',
            author: '作者',
            content: '贴图正文',
            need_open_comment: 1,
            only_fans_can_comment: 0,
            image_info: {
              image_list: [
                { image_media_id: 'IMG_MEDIA_1' },
                { image_media_id: 'IMG_MEDIA_2' }
              ]
            }
          }
        ]
      },
      {
        params: { access_token: 'TOKEN_1' },
        headers: { 'Content-Type': 'application/json; charset=utf-8' }
      }
    );
  });

  it('传入 mediaId 时上传新的图片素材并更新已有 newspic 草稿', async () => {
    await configModule.saveAccountConfig('主号', {
      appid: 'wx-main',
      appsecret: 'secret-main'
    });

    const img = await createImage('updated.jpg');

    http.get.mockResolvedValue({ data: { access_token: 'TOKEN_UPDATE', expires_in: 7200 } });
    http.post
      .mockResolvedValueOnce({ data: { media_id: 'IMG_MEDIA_UPDATED' } })
      .mockResolvedValueOnce({ data: { errcode: 0, errmsg: 'ok' } });

    const result = await newspic.publishNewspic({
      title: '更新后的贴图标题',
      author: '作者',
      content: '更新后的贴图正文',
      images: [img],
      enableComment: false,
      mediaId: 'EXISTING_NEWSPIC_ID'
    });

    expect(result).toEqual({ errcode: 0, errmsg: 'ok' });
    expect(http.post).toHaveBeenCalledTimes(2);
    expect(http.post).toHaveBeenNthCalledWith(
      2,
      'https://api.weixin.qq.com/cgi-bin/draft/update',
      {
        media_id: 'EXISTING_NEWSPIC_ID',
        index: 0,
        articles: {
          article_type: 'newspic',
          title: '更新后的贴图标题',
          author: '作者',
          content: '更新后的贴图正文',
          need_open_comment: 0,
          only_fans_can_comment: 0,
          image_info: {
            image_list: [{ image_media_id: 'IMG_MEDIA_UPDATED' }]
          }
        }
      },
      {
        params: { access_token: 'TOKEN_UPDATE' },
        headers: { 'Content-Type': 'application/json; charset=utf-8' }
      }
    );
  });

  it('传入空白 mediaId 时在准备阶段即报错，不触发图片上传，并规范化有效 mediaId', async () => {
    await configModule.saveAccountConfig('主号', {
      appid: 'wx-main',
      appsecret: 'secret-main'
    });

    const img = await createImage('check-id.jpg');

    await expect(
      newspic.publishNewspic({
        title: '空白 ID 测试',
        content: '正文内容',
        images: [img],
        mediaId: '   '
      })
    ).rejects.toThrow('缺少草稿 media_id');

    await expect(
      newspic.publishNewspic({
        title: '干跑空白 ID 测试',
        content: '正文内容',
        images: [img],
        mediaId: '',
        dryRun: true
      })
    ).rejects.toThrow('缺少草稿 media_id');

    expect(http.get).not.toHaveBeenCalled();
    expect(http.post).not.toHaveBeenCalled();

    const preview = await newspic.publishNewspic({
      title: '规范化 ID 测试',
      content: '正文内容',
      images: [img],
      mediaId: '  DRAFT_TRIM  ',
      dryRun: true
    });
    expect(preview).toMatchObject({ dryRun: true, mediaId: 'DRAFT_TRIM' });
  });
});
