import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { Command } from 'commander';
import dotenv from 'dotenv';

import { createCover } from '../core/cover';
import { parseMarkdown } from '../core/parser';
import { assertThemeExists, listAvailableThemes } from '../core/themes';
import { normalizeDraftMediaId } from '../core/wechat';
import { loadConfig, resolveWechatCredentials } from '../utils/config';
import { ensureParentDir } from '../utils/fs';
import { info, warn } from '../utils/logger';
import { registerConfigCommand } from './config';
import { registerCoverCommand } from './cover';
import { registerFixCommand } from './fix';
import { registerMd2HtmlCommand, convertMarkdownFile } from './md2html';
import { registerNewspicCommand } from './newspic';
import { publishDraft, registerPublishCommand } from './publish';

dotenv.config();

const EXAMPLES_TEXT = [
  '常用示例:',
  '  $ wxgzh article.md',
  '  $ wxgzh article.md --account 公众号名称1',
  '  $ wxgzh article.md --theme blue',
  '  $ wxgzh article.md --author "wxgzh" --digest "这是一篇摘要"',
  '  $ wxgzh article.md --cover ./cover.jpg',
  '  $ wxgzh article.md --media-id 草稿media_id',
  '  $ wxgzh config --list',
  '  $ wxgzh config --list-themes',
  '  $ wxgzh md2html --from article.md --to .wxgzh/article.html',
  '  $ wxgzh fix .wxgzh/article.html --no-upload',
  '  $ wxgzh cover --title "我的文章" --to .wxgzh/cover.jpg',
  '  $ wxgzh publish --article .wxgzh/article.html --cover .wxgzh/cover.jpg',
  '  $ wxgzh publish --article .wxgzh/article.html --cover .wxgzh/cover.jpg --media-id 草稿media_id',
  '  $ wxgzh newspic --title "周末随手拍" --content "分享几张照片" --images ./photos/',
  '  $ wxgzh newspic note.md --account 公众号名称1'
].join('\n');

function getCliVersion(): string {
  const packageJsonPath = path.resolve(__dirname, '../../package.json');
  const packageJson = JSON.parse(readFileSync(packageJsonPath, 'utf8')) as { version?: unknown };

  if (typeof packageJson.version !== 'string' || packageJson.version.trim() === '') {
    throw new Error('读取版本号失败: package.json 中缺少有效的 version 字段');
  }

  return packageJson.version;
}

interface RootOptions {
  theme?: string;
  author?: string;
  account?: string;
  cover?: string | boolean;
  digest?: string;
  outputDir?: string;
  enableComment?: boolean;
  mediaId?: string;
}

function resolveCoverValue(value: string | boolean | undefined): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

async function runDefaultPipeline(articlePath: string, options: RootOptions): Promise<void> {
  const mediaId = normalizeDraftMediaId(options.mediaId);
  const absoluteArticle = path.resolve(articlePath);
  const outputDir = path.resolve(options.outputDir ?? path.join(path.dirname(absoluteArticle), '.wxgzh'));
  const articleBaseName = path.basename(absoluteArticle, path.extname(absoluteArticle));
  const htmlPath = path.join(outputDir, `${articleBaseName}.html`);
  const coverPath = path.join(outputDir, `${articleBaseName}.cover.jpg`);

  const rawMarkdown = await readFile(absoluteArticle, 'utf8');
  const parsed = parseMarkdown(rawMarkdown);
  const config = await loadConfig({ account: options.account ?? parsed.metadata.account });
  const title = parsed.metadata.title ?? articleBaseName;
  const author = options.author ?? parsed.metadata.author ?? config.author ?? 'wxgzh';
  const digest = options.digest ?? parsed.metadata.digest ?? '由 wxgzh 自动生成的公众号草稿';
  const autoCoverDisabled = options.cover === false;
  const resolvedTheme = options.theme ?? parsed.metadata.theme ?? config.defaultTheme;

  await convertMarkdownFile(absoluteArticle, htmlPath, {
    account: config.account,
    theme: resolvedTheme ? assertThemeExists(resolvedTheme) : undefined,
    author
  });
  info(`已生成 HTML: ${htmlPath}`);

  const { fixHtmlFile } = await import('../core/fixer');
  const { WechatClient } = await import('../core/wechat');

  const wechat = new WechatClient(resolveWechatCredentials(config));
  const fixResult = await fixHtmlFile(htmlPath, { upload: true, wechat });
  info(`已修复并上传正文图片: ${htmlPath}`);
  for (const message of fixResult.skippedImages) {
    warn(message);
  }

  let finalCoverPath = resolveCoverValue(options.cover) ?? parsed.metadata.cover;
  if (finalCoverPath && !path.isAbsolute(finalCoverPath)) {
    finalCoverPath = path.resolve(path.dirname(absoluteArticle), finalCoverPath);
  }

  if (!finalCoverPath && !autoCoverDisabled) {
    await ensureParentDir(coverPath);
    await createCover({ title, author, outputPath: coverPath });
    finalCoverPath = coverPath;
    info(`已生成封面图: ${coverPath}`);
  }

  if (!finalCoverPath) {
    throw new Error('当前未提供封面图。请通过 --cover 指定，或去掉 --no-cover 以自动生成简易封面。');
  }

  const result = await publishDraft(htmlPath, finalCoverPath, {
    account: config.account,
    title,
    author,
    digest,
    enableComment: options.enableComment ?? parsed.metadata.enableComment ?? config.enableComment,
    mediaId
  });

  console.log(JSON.stringify(result, null, 2));
}

async function main(): Promise<void> {
  const program = new Command();

  // 外层命令与子命令存在同名选项（如 publish 的 --cover），必须启用 positional options：
  // 子命令名之后出现的选项只归子命令所有，避免外层 --cover/--no-cover 吞掉 publish 的 --cover 参数
  program.enablePositionalOptions();

  program
    .name('wxgzh')
    .description('把 Markdown 文章处理成微信公众号草稿，支持主题、图片修复、封面生成与一键发布或更新')
    .usage('[article.md] [options]')
    .helpOption('-h, --help', '查看帮助')
    .version(getCliVersion(), '-V, --version', '查看版本')
    .showHelpAfterError('(使用 --help 查看完整帮助)')
    .argument('[article]', 'Markdown 文件路径；传入后会自动执行 md2html -> fix -> cover -> publish')
    .option('--theme <theme>', `指定主题名，可用值：${listAvailableThemes().join(', ')}`)
    .option('--author <author>', '覆盖作者名；未传时优先使用 front matter 或 config 中的 author')
    .option('--account <name>', '指定本次发布使用的公众号账号')
    .option('--media-id <id>', '更新指定 media_id 的已有草稿，而不是新建草稿')
    .option('--cover <cover.jpg>', '指定现成封面图；未传时默认自动生成')
    .option('--no-cover', '禁用自动封面生成；适合 front matter 已配置 cover 的场景')
    .option('--digest <digest>', '覆盖文章摘要；未传时用正文二级标题自动拼接（不超过 120 个字）')
    .option('--output-dir <dir>', '指定中间产物输出目录，默认写入文章同级 .wxgzh/')
    .option('--enable-comment', '为本次草稿开启评论；评论默认开启，仅用于覆盖账号的默认关闭设置')
    .addHelpText('after', `\n${EXAMPLES_TEXT}\n`)
    .action(async (article: string | undefined, options: RootOptions) => {
      if (!article) {
        program.outputHelp();
        return;
      }

      await runDefaultPipeline(article, options);
    });

  const examplesCommand = new Command('examples')
    .description('打印常用命令示例')
    .helpOption('-h, --help', '查看帮助')
    .action(() => {
      console.log(EXAMPLES_TEXT);
    });

  program.addCommand(examplesCommand);

  registerConfigCommand(program);
  registerMd2HtmlCommand(program);
  registerFixCommand(program);
  registerCoverCommand(program);
  registerPublishCommand(program);
  registerNewspicCommand(program);

  await program.parseAsync(process.argv);
}

main().catch((err: unknown) => {
  const message = err instanceof Error ? err.message : String(err);
  console.error(`❌ ${message}`);
  process.exitCode = 1;
});
