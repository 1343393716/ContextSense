'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const MD = require('../extension/libs/md.js');

test('转义：原始 HTML 不解析（防 XSS）', () => {
  const html = MD.render('<script>alert(1)</script>');
  assert.ok(!html.includes('<script>'));
  assert.ok(html.includes('&lt;script&gt;'));
});

test('标题：多级标题渲染', () => {
  const html = MD.render('# 标题一\n## 标题二');
  assert.ok(html.includes('<h1>标题一</h1>'));
  assert.ok(html.includes('<h2>标题二</h2>'));
});

test('粗体与斜体', () => {
  const html = MD.render('**粗体** 和 *斜体* 与 _斜体2_');
  assert.ok(html.includes('<strong>粗体</strong>'));
  assert.ok(html.includes('<em>斜体</em>'));
  assert.ok(html.includes('<em>斜体2</em>'));
});

test('行内代码与代码块', () => {
  const html = MD.render('使用 `code` 示例\n\n```js\nconst a = 1;\n```');
  assert.ok(html.includes('<code>code</code>'));
  assert.ok(html.includes('<pre><code>const a = 1;</code></pre>'));
});

test('无序与有序列表', () => {
  const html = MD.render('- 甲\n- 乙\n\n1. 一\n2. 二');
  assert.ok(html.includes('<ul><li>甲</li><li>乙</li></ul>'));
  assert.ok(html.includes('<ol><li>一</li><li>二</li></ol>'));
});

test('引用与分隔线', () => {
  const html = MD.render('> 引用内容\n\n---');
  assert.ok(html.includes('<blockquote>引用内容</blockquote>'));
  assert.ok(html.includes('<hr>'));
});

test('链接：仅 https/http，带安全属性', () => {
  const html = MD.render('[OpenAI](https://openai.com)');
  assert.ok(html.includes('<a href="https://openai.com" target="_blank" rel="noopener noreferrer">OpenAI</a>'));
});

test('段落与空行', () => {
  const html = MD.render('第一段\n\n第二段');
  assert.ok(html.includes('<p>第一段</p>'));
  assert.ok(html.includes('<p>第二段</p>'));
});

test('未闭合代码块兜底输出', () => {
  const html = MD.render('```\n未闭合');
  assert.ok(html.includes('<pre><code>未闭合</code></pre>'));
});
