import { Command } from 'commander';

import { prepareNewspic, publishPreparedNewspic } from '../core/newspic';
import { info, success, warn } from '../utils/logger';

interface NewspicOptions {
  account?: string;
  title?: string;
  content?: string;
  author?: string;
  image?: string[];
  images?: string;
  enableComment?: boolean;
  dryRun?: boolean;
  mediaId?: string;
}

function collectImagePath(value: string, previous: string[]): string[] {
  return [...previous, value];
}

export function registerNewspicCommand(program: Command): void {
  program
    .command('newspic')
    .alias('pic')
    .description('发布微信公众号贴图（图片消息）草稿，支持本地图片、图片目录或 Markdown 文件')
    .usage('[markdown.md] [options]')
    .helpOption('-h, --help', '查看帮助')
    .argument('[markdown]', '可选的 Markdown 文件路径，用于提取标题、纯文本正文与图片')
    .option('--title <title>', '贴图标题（不超过 32 个字）；未传 Markdown 时必填')
    .option('--content <text>', '贴图正文纯文本（不超过 1000 个字）；传入后覆盖 Markdown 正文')
    .option('--image <path>', '图片路径（支持本地路径或 URL，可重复传入，最多 20 张）', collectImagePath, [])
    .option('--images <dir>', '图片目录路径（按文件名顺序读取目录中的图片）')
    .option('--account <name>', '指定本次发布使用的公众号账号')
    .option('--media-id <id>', '更新指定 media_id 的已有贴图草稿，而不是新建草稿')
    .option('--author <author>', '覆盖作者名（不超过 16 个字）')
    .option('--enable-comment', '为本次贴图草稿开启评论；评论默认开启，仅用于覆盖账号的默认关闭设置')
    .option('--no-enable-comment', '为本次贴图草稿关闭评论')
    .option('--dry-run', '只解析和校验贴图内容并打印预览 JSON，不上传图片也不创建草稿')
    .addHelpText(
      'after',
      [
        '',
        '示例:',
        '  $ wxgzh newspic --title "周末随手拍" --content "分享几张照片" --image ./1.jpg --image ./2.jpg',
        '  $ wxgzh newspic --title "周末随手拍" --content "分享几张照片" --images ./photos/',
        '  $ wxgzh newspic note.md',
        '  $ wxgzh newspic note.md --images ./photos/ --account 公众号名称1',
        '  $ wxgzh newspic note.md --media-id 草稿media_id',
        '  $ wxgzh pic --title "快速预览" --content "只做校验" --images ./photos/ --dry-run',
        ''
      ].join('\n')
    )
    .action(async (markdownPath: string | undefined, options: NewspicOptions, command: Command) => {
      const globalOptions = (command.parent?.opts() ?? {}) as Partial<NewspicOptions>;
      const mergedOptions: NewspicOptions = {
        ...globalOptions,
        ...options
      };
      const prepared = await prepareNewspic({
        markdownPath,
        title: mergedOptions.title,
        content: mergedOptions.content,
        author: mergedOptions.author,
        account: mergedOptions.account,
        images: mergedOptions.image,
        imagesDir: mergedOptions.images,
        enableComment: mergedOptions.enableComment,
        mediaId: mergedOptions.mediaId
      });

      for (const message of prepared.warnings) {
        warn(message);
      }

      if (mergedOptions.dryRun) {
        console.log(
          JSON.stringify(
            {
              dryRun: true,
              articleType: 'newspic',
              account: prepared.account,
              title: prepared.title,
              author: prepared.author,
              content: prepared.content,
              contentLength: [...prepared.content].length,
              imageCount: prepared.images.length,
              images: prepared.images,
              enableComment: prepared.enableComment,
              warnings: prepared.warnings,
              ...(prepared.mediaId !== undefined ? { mediaId: prepared.mediaId } : {})
            },
            null,
            2
          )
        );
        return;
      }

      info(`正在上传 ${prepared.images.length} 张贴图图片到微信素材库...`);
      const result = await publishPreparedNewspic(prepared);
      success(prepared.mediaId !== undefined ? '贴图草稿更新成功' : '贴图草稿创建成功');
      console.log(JSON.stringify(result, null, 2));
    });
}
