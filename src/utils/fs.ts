import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { warn } from './logger';

// 密钥类文件（appsecret、access_token）只允许当前用户读写
const PRIVATE_FILE_MODE = 0o600;

export async function ensureParentDir(filePath: string): Promise<void> {
  await mkdir(path.dirname(filePath), { recursive: true });
}

export async function writeTextFile(filePath: string, content: string): Promise<void> {
  await ensureParentDir(filePath);
  await writeFile(filePath, content, 'utf8');
}

export async function writePrivateTextFile(filePath: string, content: string): Promise<void> {
  await ensureParentDir(filePath);
  await writeFile(filePath, content, { encoding: 'utf8', mode: PRIVATE_FILE_MODE });

  // mode 只在新建文件时生效，已有文件需要显式收紧权限
  try {
    await chmod(filePath, PRIVATE_FILE_MODE);
  } catch (error) {
    // 文件已写入成功；个别文件系统不支持 chmod 时降级为保持原权限
    warn(`收紧文件权限失败，请手动处理: ${filePath}（${error instanceof Error ? error.message : String(error)}）`);
  }
}

export async function readTextFile(filePath: string): Promise<string> {
  return readFile(filePath, 'utf8');
}
