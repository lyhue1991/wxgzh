import { describe, expect, it } from 'vitest';

import { assertThemeExists, getDefaultThemeName, isValidTheme, listAvailableThemes } from '../src/core/themes';

describe('themes', () => {
  it('列出 styles 目录下的全部主题，不含 custom.css', () => {
    expect(listAvailableThemes()).toEqual(['black', 'blue', 'brown', 'default', 'red']);
  });

  it('默认主题是 black，并且在可用主题列表里', () => {
    expect(getDefaultThemeName()).toBe('black');
    expect(listAvailableThemes()).toContain('black');
  });

  it('isValidTheme 忽略主题名首尾的空白', () => {
    expect(isValidTheme(' blue ')).toBe(true);
    expect(isValidTheme('green')).toBe(false);
    expect(isValidTheme(undefined)).toBe(false);
  });

  it('assertThemeExists 返回去掉空白的主题名', () => {
    expect(assertThemeExists(' red ')).toBe('red');
  });

  it('assertThemeExists 对不存在的主题报错并列出可用主题', () => {
    expect(() => assertThemeExists('green')).toThrow('不支持的主题: green。可用主题：black, blue, brown, default, red');
  });

  it('assertThemeExists 对空主题名报错', () => {
    expect(() => assertThemeExists('  ')).toThrow('主题名不能为空');
  });
});
