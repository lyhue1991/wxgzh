import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, expect, vi } from 'vitest';

// Windows 上 os.homedir() 不读取 HOME 环境变量，依赖它的用例无法隔离，直接跳过
export const canRedirectHome = process.platform !== 'win32';

let tempHome = '';

// 配置目录在业务模块加载时就按 os.homedir() 计算好了：
// 每个用例先把 HOME 指向临时目录，再动态 import 业务模块，保证不会读写真实的 ~/.config/wxgzh
export function useTempHome(): void {
  beforeEach(async () => {
    tempHome = await mkdtemp(path.join(os.tmpdir(), 'wxgzh-home-'));
    vi.stubEnv('HOME', tempHome);
    expect(os.homedir()).toBe(tempHome);
  });

  afterEach(async () => {
    vi.unstubAllEnvs();
    await rm(tempHome, { recursive: true, force: true });
  });
}

export function getTempConfigDir(): string {
  return path.join(tempHome, '.config', 'wxgzh');
}
