import { createReadStream } from 'node:fs';
import { access, readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import axios from 'axios';
import FormData from 'form-data';
import sharp from 'sharp';

import type { DraftPayload } from '../types';
import { writePrivateTextFile } from '../utils/fs';
import { getHttpsAgent } from '../utils/tls';

interface TokenCache {
  access_token: string;
  expires_at: number;
}

interface WechatCredentials {
  appid: string;
  appsecret: string;
}

const CONFIG_DIR = path.join(os.homedir(), '.config', 'wxgzh');
const http = axios.create({
  httpsAgent: getHttpsAgent(),
  timeout: 30_000
});

function tokenCachePath(appid: string): string {
  return path.join(CONFIG_DIR, `token.${appid}.json`);
}

async function pathExists(filePath: string): Promise<boolean> {
  try {
    await access(filePath);
    return true;
  } catch {
    return false;
  }
}

function assertWechatResponse(data: Record<string, unknown>, fallbackMessage: string): void {
  if (typeof data.errcode === 'number' && data.errcode !== 0) {
    throw new Error(`微信接口调用失败: ${data.errmsg ?? fallbackMessage} (${data.errcode})`);
  }
}

export function normalizeDraftMediaId(mediaId: string | undefined): string | undefined {
  if (mediaId === undefined) {
    return undefined;
  }

  const normalized = mediaId.trim();
  if (!normalized) {
    throw new Error('缺少草稿 media_id');
  }

  return normalized;
}

function guessContentType(fileName: string): string {
  const ext = path.extname(fileName).toLowerCase();
  if (ext === '.png') {
    return 'image/png';
  }
  if (ext === '.gif') {
    return 'image/gif';
  }
  if (ext === '.bmp') {
    return 'image/bmp';
  }
  if (ext === '.webp') {
    return 'image/webp';
  }
  if (ext === '.svg') {
    return 'image/svg+xml';
  }
  return 'image/jpeg';
}

const CONVERTIBLE_IMAGE_EXTENSIONS = new Set(['.webp', '.svg', '.avif', '.tif', '.tiff']);
const CONVERTIBLE_IMAGE_MIME_TYPES = new Set(['image/webp', 'image/svg+xml', 'image/avif', 'image/tiff']);

function shouldConvertToPng(fileName: string, contentType?: string): boolean {
  const ext = path.extname(fileName).toLowerCase();
  if (CONVERTIBLE_IMAGE_EXTENSIONS.has(ext)) {
    return true;
  }

  return contentType !== undefined && CONVERTIBLE_IMAGE_MIME_TYPES.has(contentType.toLowerCase());
}

function replaceWithPngExtension(fileName: string): string {
  const ext = path.extname(fileName);
  if (!ext) {
    return `${fileName}.png`;
  }

  return `${fileName.slice(0, -ext.length)}.png`;
}

export class WechatClient {
  constructor(private readonly credentials: WechatCredentials) {}

  private async readTokenCache(): Promise<TokenCache | null> {
    const cachePath = tokenCachePath(this.credentials.appid);
    if (!(await pathExists(cachePath))) {
      return null;
    }

    const raw = await readFile(cachePath, 'utf8');
    return JSON.parse(raw) as TokenCache;
  }

  private async writeTokenCache(cache: TokenCache): Promise<void> {
    await writePrivateTextFile(tokenCachePath(this.credentials.appid), `${JSON.stringify(cache, null, 2)}\n`);
  }

  async getAccessToken(forceRefresh = false): Promise<string> {
    if (!forceRefresh) {
      const cached = await this.readTokenCache();
      if (cached && cached.expires_at > Date.now() + 60_000) {
        return cached.access_token;
      }
    }

    const response = await http.get('https://api.weixin.qq.com/cgi-bin/token', {
      params: {
        grant_type: 'client_credential',
        appid: this.credentials.appid,
        secret: this.credentials.appsecret
      }
    });

    const data = response.data as Record<string, unknown>;
    assertWechatResponse(data, '获取 access_token 失败');

    const accessToken = String(data.access_token);
    const expiresIn = Number(data.expires_in ?? 7200);
    await this.writeTokenCache({
      access_token: accessToken,
      expires_at: Date.now() + Math.max(expiresIn - 300, 60) * 1000
    });

    return accessToken;
  }

  private async buildImageForm(source: string): Promise<FormData> {
    const form = new FormData();

    if (/^https?:\/\//i.test(source)) {
      const response = await http.get<ArrayBuffer>(source, { responseType: 'arraybuffer' });
      const fileName = path.basename(new URL(source).pathname || 'image.jpg') || 'image.jpg';
      const headerContentType = typeof response.headers['content-type'] === 'string'
        ? response.headers['content-type'].split(';')[0]?.trim().toLowerCase()
        : undefined;
      const contentType = headerContentType || guessContentType(fileName);
      const rawBuffer = Buffer.from(response.data);

      if (shouldConvertToPng(fileName, contentType)) {
        const pngBuffer = await sharp(rawBuffer).png().toBuffer();
        form.append('media', pngBuffer, {
          filename: replaceWithPngExtension(fileName),
          contentType: 'image/png'
        });
        return form;
      }

      form.append('media', rawBuffer, {
        filename: fileName,
        contentType
      });
      return form;
    }

    const absolutePath = path.resolve(source);
    const fileName = path.basename(absolutePath);
    const contentType = guessContentType(absolutePath);

    if (shouldConvertToPng(fileName, contentType)) {
      const pngBuffer = await sharp(absolutePath).png().toBuffer();
      form.append('media', pngBuffer, {
        filename: replaceWithPngExtension(fileName),
        contentType: 'image/png'
      });
      return form;
    }

    form.append('media', createReadStream(absolutePath), {
      filename: fileName,
      contentType
    });
    return form;
  }

  async uploadArticleImage(source: string): Promise<string> {
    const accessToken = await this.getAccessToken();
    const form = await this.buildImageForm(source);
    const response = await http.post(
      'https://api.weixin.qq.com/cgi-bin/media/uploadimg',
      form,
      {
        params: { access_token: accessToken },
        headers: form.getHeaders()
      }
    );

    const data = response.data as Record<string, unknown>;
    assertWechatResponse(data, '上传正文图片失败');

    if (!data.url) {
      throw new Error('微信未返回正文图片地址');
    }

    return String(data.url).split('?')[0] ?? String(data.url);
  }

  private async uploadMaterial(
    source: string,
    type: 'thumb' | 'image',
    fallbackMessage: string,
    missingMediaIdMessage: string
  ): Promise<{ mediaId: string; url?: string }> {
    const accessToken = await this.getAccessToken();
    const form = await this.buildImageForm(source);
    const response = await http.post(
      'https://api.weixin.qq.com/cgi-bin/material/add_material',
      form,
      {
        params: { access_token: accessToken, type },
        headers: form.getHeaders()
      }
    );

    const data = response.data as Record<string, unknown>;
    assertWechatResponse(data, fallbackMessage);

    if (!data.media_id) {
      throw new Error(missingMediaIdMessage);
    }

    return {
      mediaId: String(data.media_id),
      url: typeof data.url === 'string' ? String(data.url).split('?')[0] : undefined
    };
  }

  async uploadCoverImage(source: string): Promise<{ mediaId: string; url?: string }> {
    return this.uploadMaterial(source, 'thumb', '上传封面失败', '微信未返回封面 media_id');
  }

  async uploadImageMaterial(source: string): Promise<{ mediaId: string; url?: string }> {
    return this.uploadMaterial(source, 'image', '上传贴图图片失败', '微信未返回图片 media_id');
  }

  private buildDraftArticle(payload: DraftPayload): Record<string, unknown> {
    if (payload.articleType === 'newspic') {
      if (payload.imageMediaIds.length === 0) {
        throw new Error('贴图至少需要 1 张图片');
      }

      if (payload.imageMediaIds.length > 20) {
        throw new Error(`贴图最多支持 20 张图片，当前为 ${payload.imageMediaIds.length} 张`);
      }

      return {
        article_type: 'newspic',
        title: payload.title,
        ...(payload.author ? { author: payload.author } : {}),
        content: payload.content,
        need_open_comment: payload.enableComment ? 1 : 0,
        only_fans_can_comment: 0,
        image_info: {
          image_list: payload.imageMediaIds.map((mediaId) => ({ image_media_id: mediaId }))
        }
      };
    }

    return {
      title: payload.title,
      author: payload.author,
      digest: payload.digest,
      content: payload.content,
      thumb_media_id: payload.thumbMediaId,
      need_open_comment: payload.enableComment ? 1 : 0,
      only_fans_can_comment: 0
    };
  }

  async createDraft(payload: DraftPayload): Promise<Record<string, unknown>> {
    const accessToken = await this.getAccessToken();
    const article = this.buildDraftArticle(payload);

    const response = await http.post(
      'https://api.weixin.qq.com/cgi-bin/draft/add',
      {
        articles: [article]
      },
      {
        params: { access_token: accessToken },
        headers: { 'Content-Type': 'application/json; charset=utf-8' }
      }
    );

    const data = response.data as Record<string, unknown>;
    assertWechatResponse(data, '创建草稿失败');
    return data;
  }

  async updateDraft(mediaId: string, payload: DraftPayload): Promise<Record<string, unknown>> {
    const normalizedMediaId = normalizeDraftMediaId(mediaId);
    if (!normalizedMediaId) {
      throw new Error('缺少草稿 media_id');
    }

    const accessToken = await this.getAccessToken();
    const article = this.buildDraftArticle(payload);

    const response = await http.post(
      'https://api.weixin.qq.com/cgi-bin/draft/update',
      {
        media_id: normalizedMediaId,
        index: 0,
        articles: article
      },
      {
        params: { access_token: accessToken },
        headers: { 'Content-Type': 'application/json; charset=utf-8' }
      }
    );

    const data = response.data as Record<string, unknown>;
    assertWechatResponse(data, '更新草稿失败');
    return data;
  }
}
