import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { canRedirectHome, getTempConfigDir, useTempHome } from './helpers';

const { http } = vi.hoisted(() => ({ http: { get: vi.fn(), post: vi.fn() } }));

vi.mock('axios', () => ({ default: { create: () => http } }));
vi.mock('../src/utils/tls', () => ({ getHttpsAgent: () => undefined }));

useTempHome();

async function loadCli(): Promise<{
  registerConfigCommand: typeof import('../src/cli/config').registerConfigCommand;
  registerMd2HtmlCommand: typeof import('../src/cli/md2html').registerMd2HtmlCommand;
  registerNewspicCommand: typeof import('../src/cli/newspic').registerNewspicCommand;
  registerPublishCommand: typeof import('../src/cli/publish').registerPublishCommand;
}> {
  const [config, md2html, newspic, publish] = await Promise.all([
    import('../src/cli/config'),
    import('../src/cli/md2html'),
    import('../src/cli/newspic'),
    import('../src/cli/publish')
  ]);
  return {
    registerConfigCommand: config.registerConfigCommand,
    registerMd2HtmlCommand: md2html.registerMd2HtmlCommand,
    registerNewspicCommand: newspic.registerNewspicCommand,
    registerPublishCommand: publish.registerPublishCommand
  };
}

let cli: Awaited<ReturnType<typeof loadCli>>;
let tempDir: string;

beforeEach(async () => {
  tempDir = await mkdtemp(path.join(os.tmpdir(), 'wxgzh-cli-'));
  vi.resetModules();
  cli = await loadCli();
  http.get.mockReset();
  http.post.mockReset();
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(async () => {
  vi.restoreAllMocks();
  await rm(tempDir, { recursive: true, force: true });
});

function createProgram(register: (program: Command) => void): Command {
  const program = new Command();
  program.enablePositionalOptions();
  // 出错时抛出异常而不是退出进程，方便断言错误信息
  program.exitOverride().configureOutput({ writeOut: () => {}, writeErr: () => {} });
  register(program);
  return program;
}

function runConfig(...args: string[]): Promise<Command> {
  return createProgram(cli.registerConfigCommand).parseAsync(['node', 'wxgzh', 'config', ...args]);
}

function readLoggedOutput(): string {
  return vi.mocked(console.log).mock.calls.map((args) => args.join(' ')).join('\n');
}

describe.skipIf(!canRedirectHome)('config 命令', () => {
  it('保存账号后写入用户级配置文件，并把它设为默认账号', async () => {
    await runConfig('--account', '主号', '--appid', 'wx-main', '--appsecret', 'secret-main');

    const stored = JSON.parse(await readFile(path.join(getTempConfigDir(), 'wxgzh.json'), 'utf8'));
    expect(stored).toEqual({
      currentAccount: '主号',
      accounts: { 主号: { appid: 'wx-main', appsecret: 'secret-main' } }
    });
    // 输出配置时 appsecret 必须脱敏
    expect(readLoggedOutput()).not.toContain('secret-main');
    expect(readLoggedOutput()).toContain('secr***main');
  });

  it('--disable-comment 与 --enable-comment 设置账号的默认评论开关', async () => {
    await runConfig('--account', '主号', '--appid', 'wx-main', '--appsecret', 'secret-main', '--disable-comment');
    await runConfig('--account', '主号', '--default-theme', 'blue', '--author', '作者');

    const stored = JSON.parse(await readFile(path.join(getTempConfigDir(), 'wxgzh.json'), 'utf8'));
    expect(stored.accounts['主号']).toEqual({
      appid: 'wx-main',
      appsecret: 'secret-main',
      defaultTheme: 'blue',
      author: '作者',
      enableComment: false
    });

    await runConfig('--enable-comment');

    const updated = JSON.parse(await readFile(path.join(getTempConfigDir(), 'wxgzh.json'), 'utf8'));
    expect(updated.accounts['主号'].enableComment).toBe(true);
  });

  it('--list-accounts 标出默认账号', async () => {
    await runConfig('--account', '主号', '--appid', 'wx-main', '--appsecret', 'secret-main');
    await runConfig('--account', '备用号', '--appid', 'wx-backup', '--appsecret', 'secret-backup');

    await runConfig('--list-accounts');

    const output = readLoggedOutput();
    expect(output).toContain('主号 (default)');
    expect(output).toContain('备用号');
    expect(output).not.toContain('备用号 (default)');
  });

  it('--list-themes 每行输出一个主题', async () => {
    await runConfig('--list-themes');

    expect(readLoggedOutput()).toContain('black\nblue\nbrown\ndefault\nred');
  });

  it('设置不存在的主题时报错', async () => {
    await expect(runConfig('--account', '主号', '--default-theme', 'green')).rejects.toThrow('不支持的主题: green');
  });

  it('只传 appid 或 appsecret 而不指定账号时报错', async () => {
    await expect(runConfig('--appid', 'wx-main')).rejects.toThrow('必须通过 --account <name> 指定公众号账号名');
  });
});

describe.skipIf(!canRedirectHome)('md2html 命令', () => {
  it('把 Markdown 文件转换成带元数据的 HTML 文件', async () => {
    const markdownPath = path.join(tempDir, 'article.md');
    const htmlPath = path.join(tempDir, 'out', 'article.html');
    await writeFile(markdownPath, '---\ntitle: 文章标题\nauthor: 作者\n---\n\n正文内容', 'utf8');

    await createProgram(cli.registerMd2HtmlCommand).parseAsync([
      'node',
      'wxgzh',
      'md2html',
      '--from',
      markdownPath,
      '--to',
      htmlPath
    ]);

    const html = await readFile(htmlPath, 'utf8');
    expect(html).toContain('<meta name="wxgzh:title" content="文章标题">');
    expect(html).toContain('<meta name="wxgzh:sourceDir" content="' + tempDir + '">');
    expect(html).toContain('正文内容');
  });
});

describe.skipIf(!canRedirectHome)('publish 命令', () => {
  it('传入 --media-id 时上传新封面并原地更新已有草稿', async () => {
    await runConfig('--account', '主号', '--appid', 'wx-main', '--appsecret', 'secret-main');
    vi.mocked(console.log).mockClear();

    const articlePath = path.join(tempDir, 'article.html');
    const coverPath = path.join(tempDir, 'cover.jpg');
    await writeFile(
      articlePath,
      [
        '<!DOCTYPE html><html><head>',
        '<meta name="wxgzh:title" content="更新后的文章标题">',
        '<meta name="wxgzh:author" content="测试作者">',
        '<meta name="wxgzh:digest" content="更新后的摘要">',
        '<meta name="wxgzh:account" content="主号">',
        '</head><body><div id="write"><article><p>更新后的正文</p></article></div></body></html>'
      ].join(''),
      'utf8'
    );
    await writeFile(coverPath, Buffer.from([0xff, 0xd8, 0xff, 0xd9]));

    http.get.mockResolvedValue({ data: { access_token: 'TOKEN_CLI', expires_in: 7200 } });
    http.post
      .mockResolvedValueOnce({ data: { media_id: 'THUMB_UPDATED' } })
      .mockResolvedValueOnce({ data: { errcode: 0, errmsg: 'ok' } });

    await createProgram(cli.registerPublishCommand).parseAsync([
      'node',
      'wxgzh',
      'publish',
      '--article',
      articlePath,
      '--cover',
      coverPath,
      '--media-id',
      'EXISTING_DRAFT_ID'
    ]);

    expect(http.post).toHaveBeenCalledTimes(2);
    expect(http.post).toHaveBeenNthCalledWith(
      1,
      'https://api.weixin.qq.com/cgi-bin/material/add_material',
      expect.anything(),
      { params: { access_token: 'TOKEN_CLI', type: 'thumb' }, headers: expect.anything() }
    );
    expect(http.post).toHaveBeenNthCalledWith(
      2,
      'https://api.weixin.qq.com/cgi-bin/draft/update',
      {
        media_id: 'EXISTING_DRAFT_ID',
        index: 0,
        articles: {
          title: '更新后的文章标题',
          author: '测试作者',
          digest: '更新后的摘要',
          content: '<p>更新后的正文</p>',
          thumb_media_id: 'THUMB_UPDATED',
          need_open_comment: 1,
          only_fans_can_comment: 0
        }
      },
      {
        params: { access_token: 'TOKEN_CLI' },
        headers: { 'Content-Type': 'application/json; charset=utf-8' }
      }
    );
    expect(readLoggedOutput()).toContain('草稿更新成功');
  });

  it('传入空白 --media-id 时直接报错，不会先上传封面图', async () => {
    await runConfig('--account', '主号', '--appid', 'wx-main', '--appsecret', 'secret-main');

    const articlePath = path.join(tempDir, 'article.html');
    const coverPath = path.join(tempDir, 'cover.jpg');
    await writeFile(articlePath, '<!DOCTYPE html><html><body><p>正文</p></body></html>', 'utf8');
    await writeFile(coverPath, Buffer.from([0xff, 0xd8, 0xff, 0xd9]));

    await expect(
      createProgram(cli.registerPublishCommand).parseAsync([
        'node',
        'wxgzh',
        'publish',
        '--article',
        articlePath,
        '--cover',
        coverPath,
        '--media-id',
        '   '
      ])
    ).rejects.toThrow('缺少草稿 media_id');

    expect(http.get).not.toHaveBeenCalled();
    expect(http.post).not.toHaveBeenCalled();
  });

  it('支持父命令透传全局 --media-id，且子命令 --media-id 与 --cover 始终优先于父命令', async () => {
    await runConfig('--account', '主号', '--appid', 'wx-main', '--appsecret', 'secret-main');
    vi.mocked(console.log).mockClear();

    const articlePath = path.join(tempDir, 'article.html');
    const coverPath = path.join(tempDir, 'cover.jpg');
    await writeFile(
      articlePath,
      '<!DOCTYPE html><html><head><meta name="wxgzh:title" content="标题"></head><body><div id="write"><article><p>正文</p></article></div></body></html>',
      'utf8'
    );
    await writeFile(coverPath, Buffer.from([0xff, 0xd8, 0xff, 0xd9]));

    const buildRootWithPublish = (): Command => {
      const program = new Command();
      program.enablePositionalOptions();
      program.exitOverride().configureOutput({ writeOut: () => {}, writeErr: () => {} });
      program.option('--media-id <id>').option('--account <name>').option('--cover <cover.jpg>').option('--no-cover');
      cli.registerPublishCommand(program);
      return program;
    };

    http.get.mockResolvedValue({ data: { access_token: 'TOKEN_GLOBAL', expires_in: 7200 } });
    http.post
      .mockResolvedValueOnce({ data: { media_id: 'THUMB_1' } })
      .mockResolvedValueOnce({ data: { errcode: 0, errmsg: 'ok' } });

    // 父命令有 --media-id 和 --no-cover 时，子命令应继承 --media-id 且保留子命令必填 --cover
    await buildRootWithPublish().parseAsync([
      'node',
      'wxgzh',
      '--media-id',
      'GLOBAL_DRAFT_ID',
      '--no-cover',
      'publish',
      '--article',
      articlePath,
      '--cover',
      coverPath
    ]);

    expect(http.post).toHaveBeenNthCalledWith(
      2,
      'https://api.weixin.qq.com/cgi-bin/draft/update',
      expect.objectContaining({ media_id: 'GLOBAL_DRAFT_ID' }),
      expect.anything()
    );

    http.post.mockReset();
    http.post
      .mockResolvedValueOnce({ data: { media_id: 'THUMB_2' } })
      .mockResolvedValueOnce({ data: { errcode: 0, errmsg: 'ok' } });

    // 父子同时提供 --media-id 时，子命令应优先
    await buildRootWithPublish().parseAsync([
      'node',
      'wxgzh',
      '--media-id',
      'GLOBAL_DRAFT_ID',
      'publish',
      '--article',
      articlePath,
      '--cover',
      coverPath,
      '--media-id',
      'LOCAL_DRAFT_ID'
    ]);

    expect(http.post).toHaveBeenNthCalledWith(
      2,
      'https://api.weixin.qq.com/cgi-bin/draft/update',
      expect.objectContaining({ media_id: 'LOCAL_DRAFT_ID' }),
      expect.anything()
    );
  });
});

describe.skipIf(!canRedirectHome)('newspic 命令', () => {
  it('支持通过 --images 目录和 --dry-run 预览贴图，超过 9 张只打印 warn', async () => {
    const photosDir = path.join(tempDir, 'photos');
    await mkdir(photosDir, { recursive: true });
    for (let index = 1; index <= 10; index += 1) {
      await writeFile(path.join(photosDir, `${index}.jpg`), Buffer.from([0xff, 0xd8, 0xff, 0xd9]));
    }

    await createProgram(cli.registerNewspicCommand).parseAsync([
      'node',
      'wxgzh',
      'newspic',
      '--title',
      '十图测试',
      '--content',
      '十张图正文',
      '--images',
      photosDir,
      '--dry-run'
    ]);

    const warnOutput = vi.mocked(console.warn).mock.calls.map((args) => args.join(' ')).join('\n');
    expect(warnOutput).toContain('超过 9 张');

    const output = JSON.parse(readLoggedOutput()) as {
      dryRun: boolean;
      articleType: string;
      imageCount: number;
      images: string[];
    };
    expect(output.dryRun).toBe(true);
    expect(output.articleType).toBe('newspic');
    expect(output.imageCount).toBe(10);
    expect(output.images[0]).toMatch(/1\.jpg$/);
    expect(output.images[9]).toMatch(/10\.jpg$/);
  });

  it('支持通过别名 pic 与多个 --image 从 Markdown 发布贴图草稿', async () => {
    await runConfig('--account', '主号', '--appid', 'wx-main', '--appsecret', 'secret-main');
    vi.mocked(console.log).mockClear();

    const img1 = path.join(tempDir, 'a.jpg');
    const img2 = path.join(tempDir, 'b.png');
    await writeFile(img1, Buffer.from([0xff, 0xd8, 0xff, 0xd9]));
    await writeFile(img2, Buffer.from([0x89, 0x50, 0x4e, 0x47]));

    const mdPath = path.join(tempDir, 'note.md');
    await writeFile(mdPath, '# Markdown 标题\n\n这是纯文本正文。', 'utf8');

    http.get.mockResolvedValue({ data: { access_token: 'TOKEN_CLI', expires_in: 7200 } });
    http.post
      .mockResolvedValueOnce({ data: { media_id: 'MEDIA_A' } })
      .mockResolvedValueOnce({ data: { media_id: 'MEDIA_B' } })
      .mockResolvedValueOnce({ data: { media_id: 'DRAFT_NEWSPIC' } });

    await createProgram(cli.registerNewspicCommand).parseAsync([
      'node',
      'wxgzh',
      'pic',
      mdPath,
      '--image',
      img1,
      '--image',
      img2,
      '--no-enable-comment'
    ]);

    const draftRequest = http.post.mock.calls[2]?.[1] as {
      articles: Array<{
        article_type: string;
        title: string;
        content: string;
        need_open_comment: number;
        image_info: { image_list: Array<{ image_media_id: string }> };
      }>;
    };

    expect(draftRequest.articles[0]).toMatchObject({
      article_type: 'newspic',
      title: 'Markdown 标题',
      content: '这是纯文本正文。',
      need_open_comment: 0,
      image_info: {
        image_list: [{ image_media_id: 'MEDIA_A' }, { image_media_id: 'MEDIA_B' }]
      }
    });
    expect(readLoggedOutput()).toContain('DRAFT_NEWSPIC');
  });

  it('标题超限时命令行直接报错', async () => {
    const img = path.join(tempDir, 'a.jpg');
    await writeFile(img, Buffer.from([0xff, 0xd8, 0xff, 0xd9]));

    await expect(
      createProgram(cli.registerNewspicCommand).parseAsync([
        'node',
        'wxgzh',
        'newspic',
        '--title',
        '标'.repeat(33),
        '--content',
        '正文',
        '--image',
        img
      ])
    ).rejects.toThrow('贴图标题不能超过 32 个字');
  });

  it('传入 --media-id 时原地更新已有贴图草稿', async () => {
    await runConfig('--account', '主号', '--appid', 'wx-main', '--appsecret', 'secret-main');
    vi.mocked(console.log).mockClear();

    const img = path.join(tempDir, 'updated.jpg');
    await writeFile(img, Buffer.from([0xff, 0xd8, 0xff, 0xd9]));

    http.get.mockResolvedValue({ data: { access_token: 'TOKEN_PIC', expires_in: 7200 } });
    http.post
      .mockResolvedValueOnce({ data: { media_id: 'IMG_MEDIA_UPDATED' } })
      .mockResolvedValueOnce({ data: { errcode: 0, errmsg: 'ok' } });

    await createProgram(cli.registerNewspicCommand).parseAsync([
      'node',
      'wxgzh',
      'newspic',
      '--title',
      '更新贴图',
      '--content',
      '更新贴图正文',
      '--image',
      img,
      '--media-id',
      'EXISTING_NEWSPIC_ID',
      '--no-enable-comment'
    ]);

    expect(http.post).toHaveBeenCalledTimes(2);
    expect(http.post).toHaveBeenNthCalledWith(
      2,
      'https://api.weixin.qq.com/cgi-bin/draft/update',
      {
        media_id: 'EXISTING_NEWSPIC_ID',
        index: 0,
        articles: {
          article_type: 'newspic',
          title: '更新贴图',
          content: '更新贴图正文',
          need_open_comment: 0,
          only_fans_can_comment: 0,
          image_info: {
            image_list: [{ image_media_id: 'IMG_MEDIA_UPDATED' }]
          }
        }
      },
      {
        params: { access_token: 'TOKEN_PIC' },
        headers: { 'Content-Type': 'application/json; charset=utf-8' }
      }
    );
    expect(readLoggedOutput()).toContain('贴图草稿更新成功');
  });

  it('传入空白 --media-id 时直接报错且不上传贴图图片，子命令 --media-id 优先于父命令', async () => {
    await runConfig('--account', '主号', '--appid', 'wx-main', '--appsecret', 'secret-main');
    vi.mocked(console.log).mockClear();

    const img = path.join(tempDir, 'updated.jpg');
    await writeFile(img, Buffer.from([0xff, 0xd8, 0xff, 0xd9]));

    await expect(
      createProgram(cli.registerNewspicCommand).parseAsync([
        'node',
        'wxgzh',
        'newspic',
        '--title',
        '空白ID',
        '--content',
        '正文',
        '--image',
        img,
        '--media-id',
        '   '
      ])
    ).rejects.toThrow('缺少草稿 media_id');

    expect(http.get).not.toHaveBeenCalled();
    expect(http.post).not.toHaveBeenCalled();

    const program = new Command();
    program.enablePositionalOptions();
    program.exitOverride().configureOutput({ writeOut: () => {}, writeErr: () => {} });
    program.option('--media-id <id>').option('--account <name>');
    cli.registerNewspicCommand(program);

    await program.parseAsync([
      'node',
      'wxgzh',
      '--media-id',
      'GLOBAL_PIC_ID',
      'newspic',
      '--title',
      '覆盖测试',
      '--content',
      '正文',
      '--image',
      img,
      '--media-id',
      '  LOCAL_PIC_ID  ',
      '--dry-run'
    ]);

    const output = JSON.parse(readLoggedOutput()) as { mediaId?: string };
    expect(output.mediaId).toBe('LOCAL_PIC_ID');
  });
});
