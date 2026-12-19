import { readFile, readdir, stat } from 'node:fs/promises';
import path from 'node:path';

import * as cheerio from 'cheerio';

import type { WxgzhConfig } from '../types';
import { loadConfig, resolveWechatCredentials } from '../utils/config';
import { parseMarkdown } from './parser';
import { normalizeDraftMediaId, WechatClient } from './wechat';

export const MAX_NEWSPIC_TITLE_LENGTH = 32;
export const MAX_NEWSPIC_AUTHOR_LENGTH = 16;
export const MAX_NEWSPIC_CONTENT_LENGTH = 1000;
export const MAX_NEWSPIC_IMAGES = 20;
export const RECOMMENDED_NEWSPIC_IMAGES = 9;

const SUPPORTED_DIRECTORY_IMAGE_EXTENSIONS = new Set([
  '.jpg',
  '.jpeg',
  '.png',
  '.gif',
  '.bmp',
  '.webp'
]);

const HTML_ENTITIES: Record<string, string> = {
  '&nbsp;': ' ',
  '&lt;': '<',
  '&gt;': '>',
  '&amp;': '&',
  '&quot;': '"',
  '&#39;': "'",
  '&apos;': "'"
};

export interface PrepareNewspicOptions {
  markdownPath?: string;
  title?: string;
  content?: string;
  author?: string;
  account?: string;
  images?: string[];
  imagesDir?: string;
  enableComment?: boolean;
  mediaId?: string;
}

export interface PreparedNewspic {
  title: string;
  author?: string;
  content: string;
  images: string[];
  account?: string;
  enableComment: boolean;
  warnings: string[];
  config: WxgzhConfig;
  mediaId?: string;
}

export interface PublishNewspicOptions extends PrepareNewspicOptions {
  dryRun?: boolean;
  wechat?: WechatClient;
}

function isRemoteUrl(value: string): boolean {
  return /^https?:\/\//i.test(value);
}

function isPlaceholderImage(value: string | undefined): boolean {
  if (!value) {
    return true;
  }

  const trimmed = value.trim();
  return trimmed === '' || trimmed.startsWith('data:') || trimmed === 'about:blank';
}

function resolveImagePath(baseDir: string, rawSource: string): string {
  const trimmed = rawSource.trim();
  if (isRemoteUrl(trimmed) || path.isAbsolute(trimmed)) {
    return trimmed;
  }

  const decoded = (() => {
    try {
      return decodeURIComponent(trimmed);
    } catch {
      return trimmed;
    }
  })();

  return path.resolve(baseDir, decoded);
}

function decodeHtmlEntities(text: string): string {
  return text.replace(/&(?:[a-zA-Z]+|#x[0-9a-fA-F]+|#\d+);/g, (entity) => {
    const mapped = HTML_ENTITIES[entity.toLowerCase()];
    if (mapped !== undefined) {
      return mapped;
    }

    const hexMatch = entity.match(/^&#x([0-9a-fA-F]+);$/i);
    if (hexMatch) {
      return String.fromCodePoint(Number.parseInt(hexMatch[1], 16));
    }

    const numMatch = entity.match(/^&#(\d+);$/);
    if (numMatch) {
      return String.fromCodePoint(Number.parseInt(numMatch[1], 10));
    }

    return entity;
  });
}

function cleanInlineMarkdown(text: string): string {
  let result = text;

  // 行内链接：[文字](url "title") -> 文字；无文字时回退 url
  result = result.replace(/\[([^\]]*)\]\((<[^>]+>|[^)\s]+)(?:\s+(?:"[^"]*"|'[^']*'))?\)/g, (_, label: string, url: string) => {
    const cleanLabel = label.trim();
    if (cleanLabel) {
      return cleanLabel;
    }

    return url.replace(/^<|>$/g, '').trim();
  });

  // 自动链接：<https://example.com> -> https://example.com
  result = result.replace(/<(https?:\/\/[^>]+)>/gi, '$1');

  // HTML 换行与标签清理
  result = result.replace(/<br\s*\/?>/gi, '\n');
  result = result.replace(/<\/(?:p|div|h[1-6]|li|tr|blockquote)>/gi, '\n');
  result = result.replace(/<[^>]+>/g, '');
  result = decodeHtmlEntities(result);

  // 强调、删除线与行内代码
  result = result.replace(/`([^`]+)`/g, '$1');
  result = result.replace(/\*\*([^*]+)\*\*/g, '$1');
  result = result.replace(/(?<!\w)__([^_]+)__(?!\w)/g, '$1');
  result = result.replace(/\*([^*]+)\*/g, '$1');
  result = result.replace(/(?<!\w)_([^_]+)_(?!\w)/g, '$1');
  result = result.replace(/~~([^~]+)~~/g, '$1');

  return result;
}

function extractHtmlImagesFromLine(line: string, baseDir: string, images: string[]): { cleaned: string; hadImage: boolean } {
  let hadImage = false;
  const cleaned = line.replace(/<img\b[^>]*>/gi, (tag) => {
    hadImage = true;
    const $ = cheerio.load(tag, null, false);
    const $img = $('img').first();
    const lazySrc = $img.attr('data-src');
    const directSrc = $img.attr('src');
    const source = !isPlaceholderImage(lazySrc)
      ? lazySrc?.trim()
      : !isPlaceholderImage(directSrc)
        ? directSrc?.trim()
        : undefined;

    if (source) {
      images.push(resolveImagePath(baseDir, source));
    }

    return '';
  });

  return { cleaned, hadImage };
}

export function extractNewspicFromMarkdown(markdownBody: string, baseDir: string): { content: string; images: string[] } {
  const lines = markdownBody.split(/\r?\n/);
  const outputLines: string[] = [];
  const images: string[] = [];
  let fenceMarker: string | undefined;

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    const fenceMatch = trimmed.match(/^(`{3,}|~{3,})/);

    if (fenceMatch) {
      const marker = fenceMatch[1][0];
      if (!fenceMarker) {
        fenceMarker = marker;
        continue;
      }

      if (fenceMarker === marker) {
        fenceMarker = undefined;
        continue;
      }
    }

    if (fenceMarker) {
      outputLines.push(rawLine);
      continue;
    }

    let line = rawLine;
    let hadImage = false;

    line = line.replace(/!\[[^\]]*\]\((<[^>]+>|[^)\s]+)(?:\s+(?:"[^"]*"|'[^']*'))?\)/g, (_, rawTarget: string) => {
      hadImage = true;
      const cleanedTarget = rawTarget.replace(/^<|>$/g, '').trim();
      if (!isPlaceholderImage(cleanedTarget)) {
        images.push(resolveImagePath(baseDir, cleanedTarget));
      }

      return '';
    });

    const htmlImgResult = extractHtmlImagesFromLine(line, baseDir, images);
    if (htmlImgResult.hadImage) {
      hadImage = true;
      line = htmlImgResult.cleaned;
    }

    // 水平分割线单独一行直接移除
    if (/^\s*(?:[-*_]\s*){3,}$/.test(line)) {
      continue;
    }

    // 去掉标题前缀与引用前缀，保留可读文字
    line = line.replace(/^\s*#{1,6}\s+/, '');
    line = line.replace(/^\s*(?:>\s?)+/, '');
    line = line.replace(/^(\s*)[-*+]\s+\[[ xX]\]\s+/, '$1- ');
    line = cleanInlineMarkdown(line);

    const normalizedLine = line.replace(/[ \t]+$/g, '');
    if (hadImage && normalizedLine.trim() === '') {
      continue;
    }

    outputLines.push(normalizedLine);
  }

  const content = outputLines
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return { content, images };
}

export async function loadImagesFromDirectory(dirPath: string): Promise<string[]> {
  const resolvedDir = path.resolve(dirPath);
  let dirStat;

  try {
    dirStat = await stat(resolvedDir);
  } catch {
    throw new Error(`图片目录不存在: ${resolvedDir}`);
  }

  if (!dirStat.isDirectory()) {
    throw new Error(`--images 指定的路径不是目录: ${resolvedDir}`);
  }

  const entries = await readdir(resolvedDir, { withFileTypes: true });
  const imageFiles = entries
    .filter((entry) => entry.isFile() && !entry.name.startsWith('.'))
    .map((entry) => entry.name)
    .filter((fileName) => SUPPORTED_DIRECTORY_IMAGE_EXTENSIONS.has(path.extname(fileName).toLowerCase()))
    .sort((left, right) => left.localeCompare(right, 'en', { numeric: true }))
    .map((fileName) => path.join(resolvedDir, fileName));

  if (imageFiles.length === 0) {
    throw new Error(`图片目录中未找到支持的图片文件: ${resolvedDir}`);
  }

  return imageFiles;
}

async function assertImageFilesExist(images: string[]): Promise<void> {
  for (const image of images) {
    if (isRemoteUrl(image)) {
      continue;
    }

    let fileStat;
    try {
      fileStat = await stat(image);
    } catch {
      throw new Error(`贴图图片不存在: ${image}`);
    }

    if (fileStat.isDirectory()) {
      throw new Error(`贴图图片路径不能是目录（读取目录请使用 --images）: ${image}`);
    }

    if (!fileStat.isFile()) {
      throw new Error(`贴图图片路径不是有效文件: ${image}`);
    }
  }
}

export async function validateNewspicInput(input: {
  title: string;
  content: string;
  author?: string;
  images: string[];
}): Promise<string[]> {
  const warnings: string[] = [];
  const titleLength = [...input.title].length;
  const contentLength = [...input.content].length;

  if (!input.title.trim()) {
    throw new Error('缺少贴图标题，请通过 --title、front matter title 或 Markdown 一级标题提供');
  }

  if (titleLength > MAX_NEWSPIC_TITLE_LENGTH) {
    throw new Error(`贴图标题不能超过 ${MAX_NEWSPIC_TITLE_LENGTH} 个字，当前为 ${titleLength} 个字`);
  }

  if (input.author) {
    const authorLength = [...input.author].length;
    if (authorLength > MAX_NEWSPIC_AUTHOR_LENGTH) {
      throw new Error(`作者名不能超过 ${MAX_NEWSPIC_AUTHOR_LENGTH} 个字，当前为 ${authorLength} 个字`);
    }
  }

  if (!input.content.trim()) {
    throw new Error('缺少贴图正文，请通过 --content 或在 Markdown 中编写正文内容');
  }

  if (contentLength > MAX_NEWSPIC_CONTENT_LENGTH) {
    throw new Error(`贴图正文不能超过 ${MAX_NEWSPIC_CONTENT_LENGTH} 个字，当前为 ${contentLength} 个字`);
  }

  if (input.images.length === 0) {
    throw new Error('贴图至少需要 1 张图片，请通过 --image、--images 或在 Markdown 中引入图片');
  }

  if (input.images.length > MAX_NEWSPIC_IMAGES) {
    throw new Error(`贴图最多支持 ${MAX_NEWSPIC_IMAGES} 张图片，当前为 ${input.images.length} 张`);
  }

  if (input.images.length > RECOMMENDED_NEWSPIC_IMAGES) {
    warnings.push(
      `当前共 ${input.images.length} 张图片（超过 ${RECOMMENDED_NEWSPIC_IMAGES} 张）；微信 API 最多支持 ${MAX_NEWSPIC_IMAGES} 张，部分公众号后台或客户端界面可能推荐 ${RECOMMENDED_NEWSPIC_IMAGES} 张以内`
    );
  }

  await assertImageFilesExist(input.images);
  return warnings;
}

export async function prepareNewspic(options: PrepareNewspicOptions): Promise<PreparedNewspic> {
  const mediaId = normalizeDraftMediaId(options.mediaId);
  let markdownMetadataTitle: string | undefined;
  let markdownMetadataAuthor: string | undefined;
  let markdownMetadataAccount: string | undefined;
  let markdownMetadataEnableComment: boolean | undefined;
  let markdownContent = '';
  let markdownImages: string[] = [];

  if (options.markdownPath) {
    const absoluteMarkdownPath = path.resolve(options.markdownPath);
    let rawMarkdown: string;

    try {
      rawMarkdown = await readFile(absoluteMarkdownPath, 'utf8');
    } catch (error) {
      throw new Error(`读取 Markdown 文件失败: ${absoluteMarkdownPath}（${error instanceof Error ? error.message : String(error)}）`);
    }

    const parsed = parseMarkdown(rawMarkdown);
    markdownMetadataTitle = parsed.metadata.title;
    markdownMetadataAuthor = parsed.metadata.author;
    markdownMetadataAccount = parsed.metadata.account;
    markdownMetadataEnableComment = parsed.metadata.enableComment;

    const extracted = extractNewspicFromMarkdown(parsed.body, path.dirname(absoluteMarkdownPath));
    markdownContent = extracted.content;
    markdownImages = extracted.images;
  }

  const config = await loadConfig({ account: options.account ?? markdownMetadataAccount });
  const title = (options.title ?? markdownMetadataTitle ?? '').trim();
  const content = (options.content ?? markdownContent).trim();
  const authorCandidate = (options.author ?? markdownMetadataAuthor ?? config.author)?.trim();
  const author = authorCandidate || undefined;
  const enableComment = options.enableComment ?? markdownMetadataEnableComment ?? config.enableComment ?? true;

  const cliImages: string[] = [];
  if (options.imagesDir) {
    cliImages.push(...(await loadImagesFromDirectory(options.imagesDir)));
  }

  if (options.images && options.images.length > 0) {
    for (const image of options.images) {
      cliImages.push(resolveImagePath(process.cwd(), image));
    }
  }

  const images = cliImages.length > 0 ? cliImages : markdownImages;
  const warnings = await validateNewspicInput({ title, content, author, images });

  return {
    title,
    ...(author ? { author } : {}),
    content,
    images,
    ...(config.account ? { account: config.account } : {}),
    enableComment,
    warnings,
    config,
    ...(mediaId !== undefined ? { mediaId } : {})
  };
}

export async function publishPreparedNewspic(
  prepared: PreparedNewspic,
  options?: { wechat?: WechatClient; mediaId?: string }
): Promise<Record<string, unknown>> {
  const mediaId = normalizeDraftMediaId(options?.mediaId ?? prepared.mediaId);
  const wechat = options?.wechat ?? new WechatClient(resolveWechatCredentials(prepared.config));
  const imageMediaIds: string[] = [];

  for (const image of prepared.images) {
    const uploaded = await wechat.uploadImageMaterial(image);
    imageMediaIds.push(uploaded.mediaId);
  }

  const payload = {
    articleType: 'newspic' as const,
    title: prepared.title,
    author: prepared.author,
    content: prepared.content,
    imageMediaIds,
    enableComment: prepared.enableComment
  };

  if (mediaId !== undefined) {
    return wechat.updateDraft(mediaId, payload);
  }

  return wechat.createDraft(payload);
}

export async function publishNewspic(options: PublishNewspicOptions): Promise<Record<string, unknown>> {
  const prepared = await prepareNewspic(options);

  if (options.dryRun) {
    return {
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
    };
  }

  return publishPreparedNewspic(prepared, { wechat: options.wechat, mediaId: prepared.mediaId });
}
