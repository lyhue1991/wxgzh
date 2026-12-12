import * as cheerio from 'cheerio';

import { describe, expect, it } from 'vitest';

import { extractPublishableContent, readHtmlMetadata, renderMarkdownToHtml } from '../src/core/converter';

describe('renderMarkdownToHtml', () => {
  it('生成带内联样式的完整文档，且不残留 style 标签', async () => {
    const html = await renderMarkdownToHtml('# 文章标题\n\n正文内容', { title: '文章标题' });
    const $ = cheerio.load(html);

    expect(html).toContain('<!DOCTYPE html>');
    expect(html).toContain('<title>文章标题</title>');
    expect(html).not.toContain('<style');
    // 公众号编辑器只保留内联样式，正文元素必须带上 style
    expect($('#write article p').attr('style')).toBeTruthy();
  });

  it('把元信息写成 meta 标签，并可由 readHtmlMetadata 读回', async () => {
    const metadata = {
      title: '文章标题',
      author: '作者',
      account: '公众号名称1',
      cover: './cover.jpg',
      enableComment: false,
      sourceDir: '/tmp/article'
    };
    const html = await renderMarkdownToHtml('正文内容', metadata);

    expect(html).toContain('<meta name="wxgzh:title" content="文章标题">');
    expect(readHtmlMetadata(html)).toEqual(metadata);
  });

  it('独立成段的图片包进 img-wrapper', async () => {
    const html = await renderMarkdownToHtml('![图片](./a.png)', {});
    const $ = cheerio.load(html);
    const wrapper = $('section.img-wrapper[data-wxgzh="image"]');

    expect(wrapper).toHaveLength(1);
    expect(wrapper.find('img').attr('src')).toBe('./a.png');
    expect(wrapper.parent().is('p')).toBe(false);
  });

  it('表格包进 tbl-wrapper', async () => {
    const html = await renderMarkdownToHtml('| 名称 | 数量 |\n| --- | --- |\n| 苹果 | 3 |', {});
    const $ = cheerio.load(html);
    const table = $('section.tbl-wrapper[data-wxgzh="table"] table');

    expect(table).toHaveLength(1);
    expect(table.find('th').first().text()).toBe('名称');
    expect(table.find('td').last().text()).toBe('3');
  });

  it('无序列表项使用自定义圆点标记', async () => {
    const html = await renderMarkdownToHtml('- 第一项\n- 第二项', {});
    const $ = cheerio.load(html);
    const markers = $('span[data-wxgzh="ul-marker"]');

    expect(markers).toHaveLength(2);
    expect(markers.first().text()).toContain('●');
    expect($('ul > li').first().children('span[data-wxgzh="li-inline"]')).toHaveLength(1);
  });

  it('有序列表按层级设置编号类型', async () => {
    const html = await renderMarkdownToHtml('1. 第一项\n   1. 嵌套项\n2. 第二项', {});
    const $ = cheerio.load(html);

    expect($('ol[type="1"]')).toHaveLength(1);
    expect($('ol[type="a"]')).toHaveLength(1);
  });

  it('代码块包进 code-block-wrapper，保留缩进与换行并做语法高亮', async () => {
    const html = await renderMarkdownToHtml('```js\nconst a = 1;\n  indented();\n```', {});
    const $ = cheerio.load(html);
    const code = $('section.code-block-wrapper pre code');

    expect(code).toHaveLength(1);
    expect(code.find('.hljs-keyword').first().text()).toBe('const');
    expect(code.html()).toContain('<br>');
    // 两格缩进对应两个不换行空格
    expect(code.text()).toContain('\u00a0\u00a0indented();');
  });

  it('代码里的 HTML 会被转义，不会成为真实的标签', async () => {
    const html = await renderMarkdownToHtml('```html\n<script>alert(1)</script>\n```', {});
    const $ = cheerio.load(html);

    expect($('script')).toHaveLength(0);
    expect($('pre code').text()).toContain('<script>alert(1)</script>');
  });

  it('行内公式与块级公式被分别包裹', async () => {
    const html = await renderMarkdownToHtml('行内 $x^2$ 公式\n\n$$\ny = mx + b\n$$\n', {});
    const $ = cheerio.load(html);

    expect($('span.math-inline[data-wxgzh="math-inline"] mjx-container')).toHaveLength(1);
    expect($('section.math-block[data-wxgzh="math-block"] mjx-container')).toHaveLength(1);
    expect(html).not.toContain('<mjx-assistive-mml');
  });

  it('引用块里的软换行被渲染成 br', async () => {
    const html = await renderMarkdownToHtml('> 第一行\n> 第二行', {});
    const $ = cheerio.load(html);

    expect($('blockquote p').html()).toContain('<br>');
  });

  it('正文第一个元素的 margin-top 被清零', async () => {
    const html = await renderMarkdownToHtml('# 文章标题\n\n正文内容', { title: '文章标题' });
    const firstChild = cheerio.load(html)('body > #write > article').children().first();

    expect(firstChild.is('h1')).toBe(true);
    expect(firstChild.attr('style')).toContain('margin-top: 0 !important');
  });

  it('已知主题生效，未知主题回退为默认主题', async () => {
    // black 与 blue 两个主题只有二级标题的配色不同，正文里要有二级标题才能区分
    const body = '# 文章标题\n\n## 小节标题\n\n正文内容';
    const defaultContent = extractPublishableContent(await renderMarkdownToHtml(body, {}));
    const blueContent = extractPublishableContent(await renderMarkdownToHtml(body, { theme: 'blue' }));
    const unknownContent = extractPublishableContent(await renderMarkdownToHtml(body, { theme: 'green' }));

    expect(blueContent).not.toBe(defaultContent);
    expect(unknownContent).toBe(defaultContent);
  });
});

describe('extractPublishableContent', () => {
  it('只返回 article 内的 HTML', async () => {
    const content = extractPublishableContent(await renderMarkdownToHtml('正文内容', { title: '文章标题' }));

    expect(content).toContain('正文内容');
    expect(content).not.toContain('<html');
    expect(content).not.toContain('<title>');
  });

  it('没有 article 时回退为 body 内的 HTML', () => {
    expect(extractPublishableContent('<html><body><p>段落</p></body></html>')).toBe('<p>段落</p>');
  });
});

describe('readHtmlMetadata', () => {
  it('只读取 wxgzh 前缀的 meta 标签，并把 enableComment 转为布尔值', () => {
    const html = [
      '<html><head>',
      '<meta name="wxgzh:title" content="文章标题">',
      '<meta name="description" content="与 wxgzh 无关的 meta">',
      '</head><body></body></html>'
    ].join('');

    expect(readHtmlMetadata(html)).toEqual({ title: '文章标题' });
    expect(readHtmlMetadata('<meta name="wxgzh:enableComment" content="true">').enableComment).toBe(true);
    expect(readHtmlMetadata('<meta name="wxgzh:enableComment" content="false">').enableComment).toBe(false);
  });
});
