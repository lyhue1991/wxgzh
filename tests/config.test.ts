import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { canRedirectHome, getTempConfigDir, useTempHome } from './helpers';

useTempHome();

type ConfigModule = typeof import('../src/utils/config');

interface StoredConfig {
  currentAccount?: string;
  accounts: Record<string, { appid?: string; appsecret?: string; enableComment?: boolean }>;
}

let config: ConfigModule;

function getConfigPath(): string {
  return path.join(getTempConfigDir(), 'wxgzh.json');
}

async function writeConfigFile(content: unknown): Promise<void> {
  await mkdir(getTempConfigDir(), { recursive: true });
  await writeFile(getConfigPath(), JSON.stringify(content), 'utf8');
}

async function readConfigFile(): Promise<StoredConfig> {
  return JSON.parse(await readFile(getConfigPath(), 'utf8')) as StoredConfig;
}

async function getFileMode(): Promise<string> {
  return ((await stat(getConfigPath())).mode & 0o777).toString(8);
}

beforeEach(async () => {
  // 屏蔽本机的 WX_* 环境变量，避免影响账号与凭据的解析
  vi.stubEnv('WX_ACCOUNT', '');
  vi.stubEnv('WX_APPID', '');
  vi.stubEnv('WX_APPSECRET', '');
  vi.resetModules();
  config = await import('../src/utils/config');
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe.skipIf(!canRedirectHome)('utils/config', () => {
  const mainAccount = { appid: 'wx-main', appsecret: 'secret-main' };
  const backupAccount = { appid: 'wx-backup', appsecret: 'secret-backup' };

  it('没有配置文件时没有任何账号', async () => {
    const loaded = await config.loadConfig();

    expect(loaded.accounts).toEqual({});
    expect(loaded.account).toBeUndefined();
    expect(loaded.appid).toBeUndefined();
  });

  it('保存账号后它成为默认账号，并且可以读回', async () => {
    await config.saveAccountConfig('主号', mainAccount);

    expect(await config.loadConfig({ account: '主号' })).toMatchObject({
      account: '主号',
      currentAccount: '主号',
      ...mainAccount,
      accounts: { 主号: mainAccount }
    });
  });

  it('账号选择优先级：命令行参数 > 环境变量 WX_ACCOUNT > 默认账号', async () => {
    await config.saveAccountConfig('主号', mainAccount);
    await config.saveAccountConfig('备用号', backupAccount);

    expect((await config.loadConfig()).account).toBe('主号');

    vi.stubEnv('WX_ACCOUNT', '备用号');
    expect((await config.loadConfig()).account).toBe('备用号');
    expect((await config.loadConfig({ account: '主号' })).account).toBe('主号');
  });

  it('环境变量里的凭据覆盖所选账号的配置', async () => {
    await config.saveAccountConfig('主号', mainAccount);
    vi.stubEnv('WX_APPID', 'wx-from-env');
    vi.stubEnv('WX_APPSECRET', 'secret-from-env');

    expect(config.resolveWechatCredentials(await config.loadConfig({ account: '主号' }))).toEqual({
      appid: 'wx-from-env',
      appsecret: 'secret-from-env'
    });
  });

  it('清洗配置：去掉首尾空白，丢弃空值、类型不符的字段和已不存在的主题', async () => {
    await writeConfigFile({
      currentAccount: ' 主号 ',
      accounts: {
        主号: { appid: ' wx-main ', appsecret: 123, author: '   ', defaultTheme: 'green', enableComment: false }
      }
    });

    const loaded = await config.loadConfig({ account: '主号' });

    expect(loaded).toMatchObject({ currentAccount: '主号', appid: 'wx-main', enableComment: false });
    expect(loaded).not.toHaveProperty('appsecret');
    expect(loaded).not.toHaveProperty('author');
    expect(loaded).not.toHaveProperty('defaultTheme');
  });

  it('兼容旧版的单账号配置格式', async () => {
    await writeConfigFile({ appid: 'wx-legacy', appsecret: 'secret-legacy' });

    expect(await config.loadConfig()).toMatchObject({
      account: 'default',
      currentAccount: 'default',
      appid: 'wx-legacy',
      appsecret: 'secret-legacy'
    });
  });

  it('新建的配置文件只允许当前用户读写', async () => {
    await config.saveAccountConfig('主号', mainAccount);

    expect(await getFileMode()).toBe('600');
  });

  it('更新已有的配置文件时同样收紧权限', async () => {
    await writeConfigFile({});
    await config.saveAccountConfig('主号', mainAccount);

    expect(await getFileMode()).toBe('600');
  });

  it('setDefaultAccount 切换默认账号', async () => {
    await config.saveAccountConfig('主号', mainAccount);
    await config.saveAccountConfig('备用号', backupAccount);

    await config.setDefaultAccount('备用号');

    expect((await config.loadConfig()).account).toBe('备用号');
    expect((await readConfigFile()).currentAccount).toBe('备用号');
  });

  it('删除当前默认账号后，改用剩余的第一个账号', async () => {
    await config.saveAccountConfig('主号', mainAccount);
    await config.saveAccountConfig('备用号', backupAccount);

    const next = await config.removeAccountConfig('主号');

    expect(next.currentAccount).toBe('备用号');
    expect(Object.keys(next.accounts)).toEqual(['备用号']);
    expect((await config.loadConfig()).account).toBe('备用号');
  });

  it('删除或设为默认的账号不存在时报错', async () => {
    await expect(config.removeAccountConfig('不存在')).rejects.toThrow('未找到公众号账号 不存在');
    await expect(config.setDefaultAccount('不存在')).rejects.toThrow('未找到公众号账号 不存在');
  });

  it('账号名不能为空', async () => {
    await expect(config.saveAccountConfig('  ', mainAccount)).rejects.toThrow('公众号账号名不能为空');
  });

  it('resolveWechatCredentials 在缺少凭据时给出中文提示', () => {
    expect(() => config.resolveWechatCredentials({ accounts: {}, account: '主号' })).toThrow(
      '未找到公众号账号 主号 的完整微信认证信息，请先运行: wxgzh config --account 主号 --appid xxx --appsecret yyy'
    );
    expect(() => config.resolveWechatCredentials({ accounts: {} })).toThrow('未配置微信认证信息');
  });

  describe('maskSecret', () => {
    it('长度不超过 8 时全部打码，更长时保留首尾各 4 位', () => {
      expect(config.maskSecret(undefined)).toBeUndefined();
      expect(config.maskSecret('12345678')).toBe('********');
      expect(config.maskSecret('abcdefghijklmnop')).toBe('abcd********mnop');
    });
  });
});
