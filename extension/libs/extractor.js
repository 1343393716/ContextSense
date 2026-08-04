/**
 * 文章正文提取（content-script 使用，Node 环境可单测）。
 *
 * 隐私红线：只读取 document.body 的公开文本（innerText / textContent），
 * 绝不读取 cookie、本地存储、输入框/密码框内容等私有数据。
 */
(function (global) {
  'use strict';

  var MAX_EXCERPT_CHARS = 500;   // 正文节选长度（规格书要求前 500 字）
  var MIN_ARTICLE_CHARS = 40;    // 判定“可用的正文”的最短长度

  var SEMANTIC_SELECTORS = [
    'article',
    '[role="main"]',
    'main',
    '#content',
    '#main-content',
    '.article-content',
    '.post-content'
  ];

  function cleanText(text) {
    return String(text || '').replace(/\s+/g, ' ').trim();
  }

  function firstChars(text, limit) {
    var t = cleanText(text);
    if (t.length <= limit) return t;
    return t.slice(0, limit) + '…';
  }

  function findTitle(doc) {
    var h1 = doc.querySelector ? doc.querySelector('h1') : null;
    var title = h1 ? cleanText(h1.innerText || h1.textContent) : '';
    return title || cleanText(doc.title) || '';
  }

  function extractArticle(doc) {
    // 1) Readability 优先（由 manifest 在 extractor 之前注入）
    if (typeof global.Readability === 'function' && typeof doc.cloneNode === 'function') {
      try {
        var clone = doc.cloneNode(true);
        var parsed = new global.Readability(clone, { charThreshold: 120 }).parse();
        if (parsed && parsed.textContent && cleanText(parsed.textContent).length >= MIN_ARTICLE_CHARS) {
          return {
            title: cleanText(parsed.title) || findTitle(doc),
            excerpt: firstChars(parsed.textContent, MAX_EXCERPT_CHARS),
            method: 'readability'
          };
        }
      } catch (err) {
        // Readability 解析失败时降级到内置提取
      }
    }

    // 2) 语义化容器
    if (doc.querySelector) {
      for (var i = 0; i < SEMANTIC_SELECTORS.length; i++) {
        var el = doc.querySelector(SEMANTIC_SELECTORS[i]);
        if (!el) continue;
        var text = cleanText(el.innerText || el.textContent);
        if (text.length >= MIN_ARTICLE_CHARS) {
          return {
            title: findTitle(doc),
            excerpt: firstChars(text, MAX_EXCERPT_CHARS),
            method: 'selector:' + SEMANTIC_SELECTORS[i]
          };
        }
      }
    }

    // 3) 兜底：全页 body 公开文本
    var bodyText = doc.body ? cleanText(doc.body.innerText || doc.body.textContent) : '';
    return {
      title: findTitle(doc),
      excerpt: firstChars(bodyText, MAX_EXCERPT_CHARS),
      method: 'body'
    };
  }

  var api = {
    extractArticle: extractArticle,
    cleanText: cleanText,
    firstChars: firstChars,
    MAX_EXCERPT_CHARS: MAX_EXCERPT_CHARS,
    MIN_ARTICLE_CHARS: MIN_ARTICLE_CHARS
  };

  global.ContextExtractor = api;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : window);
