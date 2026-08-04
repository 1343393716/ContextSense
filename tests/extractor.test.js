'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Extractor = require('../extension/libs/extractor.js');

// ---- 最小 DOM 桩（仅覆盖 extractor 用到的公开 API，不模拟私有数据） ----
function el(tag, opts = {}) {
  return {
    tagName: String(tag).toUpperCase(),
    innerText: opts.innerText || '',
    textContent: opts.textContent || opts.innerText || '',
    className: opts.className || '',
    querySelector: () => null
  };
}

function createDoc({ articleText = '', bodyText = '', h1 = '', title = '页面标题' } = {}) {
  const article = articleText ? el('article', { innerText: articleText }) : null;
  const h1El = h1 ? el('h1', { innerText: h1 }) : null;
  const body = el('body', { innerText: bodyText });
  return {
    title,
    body,
    cloneNode: () => createDoc({ articleText, bodyText, h1, title }),
    querySelector: (sel) => {
      if (sel === 'article') return article;
      if (sel === 'h1') return h1El;
      return null;
    }
  };
}

test('cleanText：折叠空白并去首尾', () => {
  assert.equal(Extractor.cleanText('  a\n\n  b\t c  '), 'a b c');
});

test('firstChars：超长截断并加省略号', () => {
  const long = 'x'.repeat(600);
  const out = Extractor.firstChars(long, 500);
  assert.equal(out.length, 501);
  assert.ok(out.endsWith('…'));
});

test('extractArticle：优先使用 article 容器（语义化标签）', () => {
  const doc = createDoc({
    articleText: '专业术语解释。'.repeat(80), // 560 字，超过 500 截断上限
    h1: '文章标题',
    title: '页面标题'
  });
  const r = Extractor.extractArticle(doc);
  assert.ok(r.method.startsWith('selector:'));
  assert.equal(r.title, '文章标题');
  assert.equal(r.excerpt.length, 501); // 500 + 省略号
});

test('extractArticle：无 article 时回退到 body 公开文本', () => {
  const doc = createDoc({ bodyText: 'B'.repeat(600) });
  const r = Extractor.extractArticle(doc);
  assert.equal(r.method, 'body');
  assert.ok(r.excerpt.endsWith('…'));
});

test('extractArticle：正文过短时不算有效正文', () => {
  const doc = createDoc({
    articleText: '太短',
    bodyText: '正文'.repeat(50),
    h1: 'H'
  });
  const r = Extractor.extractArticle(doc);
  assert.equal(r.method, 'body'); // article 文本不足 40 字，降级
  assert.ok(r.excerpt.length > 0);
});

test('extractArticle：Readability 存在时优先走 readability', () => {
  const doc = createDoc({ articleText: 'x'.repeat(100) });
  globalThis.Readability = function () {};
  globalThis.Readability.prototype.parse = function () {
    return { title: 'R标题', textContent: 'Readability 正文 '.repeat(20) };
  };
  try {
    const r = Extractor.extractArticle(doc);
    assert.equal(r.method, 'readability');
    assert.equal(r.title, 'R标题');
  } finally {
    delete globalThis.Readability;
  }
});

test('extractArticle：Readability 抛错时降级，不影响结果', () => {
  const doc = createDoc({ articleText: 'y'.repeat(100) });
  globalThis.Readability = function () {};
  globalThis.Readability.prototype.parse = function () { throw new Error('boom'); };
  try {
    const r = Extractor.extractArticle(doc);
    assert.ok(r.method.startsWith('selector:'));
  } finally {
    delete globalThis.Readability;
  }
});
