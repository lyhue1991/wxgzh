import { describe, expect, it } from 'vitest';

import { parseMarkdown } from '../src/core/parser';

describe('parseMarkdown', () => {
  it('把正文第一个一级标题作为文章标题，并从正文里移除', () => {
    const parsed = parseMarkdown('# 文章标题\n\n正文内容');

    expect(parsed.metadata.title).toBe('文章标题');
    expect(parsed.body).toBe('正文内容');
  });

  it('front matter 的标题优先于正文标题，其余元信息被保留', () => {
    const parsed = parseMarkdown([
      '---',
      'title: 文章标题',
      'author: 作者',
      'theme: blue',
      'account: 公众号名称1',
      'cover: ./cover.jpg',
      'enableComment: false',
      '---',
      '# 正文里的一级标题',
      '',
      '正文内容'
    ].join('\n'));

    expect(parsed.metadata).toMatchObject({
      title: '文章标题',
      author: '作者',
      theme: 'blue',
      account: '公众号名称1',
      cover: './cover.jpg',
      enableComment: false
    });
    expect(parsed.body).toBe('正文内容');
  });

  it('清洗元信息：去掉首尾空白，丢弃空白值与类型不符的字段', () => {
    const parsed = parseMarkdown([
      '---',
      'title: "  文章标题  "',
      'author: 123',
      'theme: "   "',
      'account: " 公众号名称1 "',
      '---',
      '正文内容'
    ].join('\n'));

    expect(parsed.metadata.title).toBe('文章标题');
    expect(parsed.metadata.account).toBe('公众号名称1');
    expect(parsed.metadata).not.toHaveProperty('author');
    expect(parsed.metadata).not.toHaveProperty('theme');
  });

  it('代码块里的 # 不被当作标题和二级标题', () => {
    const parsed = parseMarkdown([
      '# 文章标题',
      '',
      '```bash',
      '# 不是一级标题',
      '## 不是二级标题',
      '```',
      '',
      '正文内容'
    ].join('\n'));

    expect(parsed.metadata.title).toBe('文章标题');
    expect(parsed.body).toContain('# 不是一级标题');
    expect(parsed.metadata.digest).toBe('文章标题');
  });

  it('没有设置 digest 时，用全部二级标题拼接摘要', () => {
    const parsed = parseMarkdown('# 文章标题\n\n## 第一节\n\n内容\n\n## 第二节\n\n内容');

    expect(parsed.metadata.digest).toBe('第一节；第二节');
  });

  it('没有二级标题时摘要回退为标题，没有标题时使用默认摘要', () => {
    expect(parseMarkdown('# 文章标题\n\n正文').metadata.digest).toBe('文章标题');
    expect(parseMarkdown('正文').metadata.digest).toBe('由 wxgzh 自动生成的公众号草稿');
  });

  it('front matter 的 digest 优先于自动摘要', () => {
    const parsed = parseMarkdown('---\ndigest: 自定义摘要\n---\n## 第一节');

    expect(parsed.metadata.digest).toBe('自定义摘要');
  });
});

describe('自动摘要的长度限制', () => {
  // 每个二级标题 10 个字，拼接后很容易超过 120 个字
  const longHeadings = Array.from({ length: 13 }, (_, index) => `${String(index + 1).padStart(2, '0')}${'字'.repeat(8)}`);

  it('超过 120 个字时，只保留放得下的完整二级标题', () => {
    const markdown = longHeadings.map((heading) => `## ${heading}`).join('\n\n');
    const digest = parseMarkdown(markdown).metadata.digest;

    expect(digest).toBe(longHeadings.slice(0, 11).join('；'));
    expect(digest).toHaveLength(120);
  });

  it('第一个标题就超长时，截断到 120 个字', () => {
    const digest = parseMarkdown(`## ${'长'.repeat(130)}`).metadata.digest;

    expect(digest).toBe('长'.repeat(120));
  });

  it('摘要回退为标题时同样截断', () => {
    const digest = parseMarkdown(`# ${'题'.repeat(130)}`).metadata.digest;

    expect(digest).toBe('题'.repeat(120));
  });

  it('截断不会把 emoji 从中间切开', () => {
    const digest = parseMarkdown(`## ${'🚀'.repeat(130)}`).metadata.digest;

    expect(digest).toBe('🚀'.repeat(120));
  });

  it('用户显式指定的摘要不做截断', () => {
    const customDigest = '摘'.repeat(130);
    const parsed = parseMarkdown(`---\ndigest: ${customDigest}\n---\n## 第一节`);

    expect(parsed.metadata.digest).toBe(customDigest);
  });
});
