import path from 'node:path';

import { Command } from 'commander';

import { extractPublishableContent, readHtmlMetadata } from '../core/converter';
import { normalizeDraftMediaId, WechatClient } from '../core/wechat';
import { loadConfig, resolveWechatCredentials } from '../utils/config';
import { readTextFile } from '../utils/fs';
import { success } from '../utils/logger';

interface PublishOptions {
  article: string;
  cover: string;
  account?: string;
  title?: string;
  author?: string;
  digest?: string;
  enableComment?: boolean;
  mediaId?: string;
}

export interface PublishDraftOptions {
  account?: string;
  title?: string;
  author?: string;
  digest?: string;
  enableComment?: boolean;
  mediaId?: string;
}

export async function publishDraft(articlePath: string, coverPath: string, options?: PublishDraftOptions): Promise<Record<string, unknown>> {
  const mediaId = normalizeDraftMediaId(options?.mediaId);
  const html = await readTextFile(path.resolve(articlePath));
  const metadata = readHtmlMetadata(html);
  const config = await loadConfig({ account: options?.account ?? metadata.account });
  const credentials = resolveWechatCredentials(config);
  const publishableContent = extractPublishableContent(html);
  const client = new WechatClient(credentials);
  const cover = await client.uploadCoverImage(path.resolve(coverPath));

  const payload = {
    title: options?.title ?? metadata.title ?? path.basename(articlePath, path.extname(articlePath)),
    author: options?.author ?? metadata.author ?? config.author ?? 'wxgzh',
    digest: options?.digest ?? metadata.digest ?? '由 wxgzh 自动生成的公众号草稿',
    content: publishableContent,
    thumbMediaId: cover.mediaId,
    enableComment: options?.enableComment ?? metadata.enableComment ?? config.enableComment ?? true
  };

  if (mediaId !== undefined) {
    return client.updateDraft(mediaId, payload);
  }

  return client.createDraft(payload);
}

export function registerPublishCommand(program: Command): void {
  program
    .command('publish')
    .description('把 HTML 正文和封面图提交到微信公众号草稿箱；传入 --media-id 时原地更新已有草稿')
    .usage('--article <article.html> --cover <cover.jpg> [options]')
    .helpOption('-h, --help', '查看帮助')
    .requiredOption('--article <article.html>', '已处理好的 HTML 正文路径')
    .requiredOption('--cover <cover.jpg>', '封面图路径')
    .option('--media-id <id>', '更新指定 media_id 的已有草稿，而不是新建草稿')
    .option('--account <name>', '指定本次发布使用的公众号账号')
    .option('--title <title>', '覆盖文章标题')
    .option('--author <author>', '覆盖作者名')
    .option('--digest <digest>', '覆盖文章摘要')
    .option('--enable-comment', '为这篇草稿开启评论；评论默认开启，仅用于覆盖账号的默认关闭设置')
    .addHelpText(
      'after',
      [
        '',
        '示例:',
        '  $ wxgzh publish --article .wxgzh/article.html --cover .wxgzh/cover.jpg',
        '  $ wxgzh publish --article .wxgzh/article.html --cover .wxgzh/cover.jpg --account 公众号名称1',
        '  $ wxgzh publish --article .wxgzh/article.html --cover .wxgzh/cover.jpg --title "新的标题"',
        '  $ wxgzh publish --article .wxgzh/article.html --cover .wxgzh/cover.jpg --media-id 草稿media_id',
        ''
      ].join('\n')
    )
    .action(async (options: PublishOptions, command: Command) => {
      const globalOptions = (command.parent?.opts() ?? {}) as Partial<PublishOptions>;
      const mergedOptions: PublishOptions = {
        ...globalOptions,
        ...options
      };

      const result = await publishDraft(mergedOptions.article, mergedOptions.cover, {
        account: mergedOptions.account,
        title: mergedOptions.title,
        author: mergedOptions.author,
        digest: mergedOptions.digest,
        enableComment: mergedOptions.enableComment,
        mediaId: mergedOptions.mediaId
      });

      success(mergedOptions.mediaId !== undefined ? '草稿更新成功' : '草稿创建成功');
      console.log(JSON.stringify(result, null, 2));
    });
}
