import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { canRedirectHome, getTempConfigDir, useTempHome } from './helpers';

useTempHome();

async function loadCli(): Promise<{
  registerConfigCommand: typeof import('../src/cli/config').registerConfigCommand;
  registerMd2HtmlCommand: typeof import('../src/cli/md2html').registerMd2HtmlCommand;
}> {
  const [config, md2html] = await Promise.all([import('../src/cli/config'), import('../src/cli/md2html')]);
  return {
    registerConfigCommand: config.registerConfigCommand,
    registerMd2HtmlCommand: md2html.registerMd2HtmlCommand
  };
}

let cli: Awaited<ReturnType<typeof loadCli>>;
let tempDir: string;

beforeEach(async () => {
  tempDir = await mkdtemp(path.join(os.tmpdir(), 'wxgzh-cli-'));
  vi.resetModules();
  cli = await loadCli();
  vi.spyOn(console, 'log').mockImplementation(() => {});
});

afterEach(async () => {
  vi.restoreAllMocks();
  await rm(tempDir, { recursive: true, force: true });
});

function createProgram(register: (program: Command) => void): Command {
  const program = new Command();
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
