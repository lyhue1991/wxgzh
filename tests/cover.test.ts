import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { Command } from 'commander';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { registerCoverCommand } from '../src/cli/cover';
import { createCover, listCoverPresets } from '../src/core/cover';

let tempDir: string;

beforeEach(async () => {
  tempDir = await mkdtemp(path.join(os.tmpdir(), 'wxgzh-cover-'));
  vi.spyOn(console, 'log').mockImplementation(() => {});
});

afterEach(async () => {
  vi.restoreAllMocks();
  await rm(tempDir, { recursive: true, force: true });
});

function readLoggedOutput(): string {
  return vi.mocked(console.log).mock.calls.map((args) => args.join(' ')).join('\n');
}

function createCoverProgram(): Command {
  const program = new Command();
  // 出错时抛出异常而不是退出进程，方便断言错误信息
  program.exitOverride().configureOutput({ writeOut: () => {}, writeErr: () => {} });
  registerCoverCommand(program);
  return program;
}

describe('listCoverPresets', () => {
  it('列出 assets/backgrounds 下的内置背景图名称', () => {
    const presets = listCoverPresets();

    expect(presets).toEqual(expect.arrayContaining(['古风', '古风2', '星空']));
  });
});

describe('createCover', () => {
  async function renderPixels(title: string, fileName: string): Promise<Buffer> {
    const outputPath = await createCover({
      title,
      author: '作者',
      presetName: '星空',
      outputPath: path.join(tempDir, fileName),
      width: 400,
      height: 280
    });
    return sharp(outputPath).raw().toBuffer();
  }

  it('按指定尺寸输出 JPEG 封面', async () => {
    const outputPath = path.join(tempDir, 'cover.jpg');

    const result = await createCover({
      title: '我的文章',
      author: '作者',
      outputPath,
      presetName: '星空',
      width: 320,
      height: 224
    });

    expect(result).toBe(outputPath);
    expect(await sharp(outputPath).metadata()).toMatchObject({ format: 'jpeg', width: 320, height: 224 });
  });

  it('未指定尺寸时输出 1000x700', async () => {
    const outputPath = path.join(tempDir, 'cover.jpg');

    await createCover({ title: '我的文章', outputPath });

    expect(await sharp(outputPath).metadata()).toMatchObject({ format: 'jpeg', width: 1000, height: 700 });
  });

  it('标题会被绘制到封面上', async () => {
    const first = await renderPixels('第一个标题', 'a.jpg');
    const same = await renderPixels('第一个标题', 'b.jpg');
    const other = await renderPixels('另一个标题', 'c.jpg');

    expect(same.equals(first)).toBe(true);
    expect(other.equals(first)).toBe(false);
  });

  it('使用自定义背景图', async () => {
    const backgroundPath = path.join(tempDir, 'background.png');
    await sharp({
      create: { width: 400, height: 280, channels: 3, background: { r: 51, g: 102, b: 153 } }
    }).png().toFile(backgroundPath);
    const outputPath = path.join(tempDir, 'cover.jpg');

    await createCover({ title: '我的文章', outputPath, backgroundPath, width: 200, height: 140 });

    expect(await sharp(outputPath).metadata()).toMatchObject({ format: 'jpeg', width: 200, height: 140 });
  });

  it('标题带换行、书名号或 emoji 时也能生成', async () => {
    const titles = ['第一行\n第二行', '『已经带书名号』', `🚀 ${'很长的标题'.repeat(20)}`];

    for (const [index, title] of titles.entries()) {
      const outputPath = path.join(tempDir, `cover-${index}.jpg`);

      await expect(createCover({ title, outputPath, width: 200, height: 140 })).resolves.toBe(outputPath);
    }
  });
});

describe('cover 命令', () => {
  it('--list 每行输出一个内置背景图名称', async () => {
    await createCoverProgram().parseAsync(['node', 'wxgzh', 'cover', '--list']);

    expect(readLoggedOutput()).toContain('星空');
  });

  it('缺少 --title 或 --to 时报错', async () => {
    await expect(
      createCoverProgram().parseAsync(['node', 'wxgzh', 'cover', '--title', '文章标题'])
    ).rejects.toThrow('请提供 --title 和 --to');
  });

  it('生成封面图并输出成功提示', async () => {
    const outputPath = path.join(tempDir, 'cover.jpg');

    await createCoverProgram().parseAsync(['node', 'wxgzh', 'cover', '--title', '文章标题', '--to', outputPath]);

    expect((await sharp(outputPath).metadata()).format).toBe('jpeg');
    expect(readLoggedOutput()).toContain(`已生成封面图: ${outputPath}`);
  });
});
