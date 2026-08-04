/**
 * 内容脚本：监听选词、提取文章上下文、响应 popup 的拉取消息。
 *
 * 消息契约（popup -> content-script）：
 *   { type: 'GET_CONTEXT' } -> { ok, selection, context: { title, excerpt, method },
 *                                pageUrl, pageTitle }
 *
 * 隐私红线：只读取 document.body 的公开文本，不触碰 cookie、本地存储、输入框内容。
 */
(() => {
  'use strict';

  // 幂等保护：重复注入（如扩展安装后手动补注入）时直接跳过
  if (window.__CONTEXTSENSE_LOADED__) return;
  window.__CONTEXTSENSE_LOADED__ = true;

  var MAX_SELECTION_CHARS = 200;

  var lastSelection = '';
  var cachedContext = null;
  var contextUrl = '';

  // ---------- 选词 ----------
  function readSelection() {
    try {
      var sel = window.getSelection();
      if (!sel) return '';
      var text = sel.toString().replace(/\s+/g, ' ').trim();
      if (!text) return '';
      return text.length > MAX_SELECTION_CHARS
        ? text.slice(0, MAX_SELECTION_CHARS) + '…'
        : text;
    } catch (err) {
      return '';
    }
  }

  function captureSelection() {
    var text = readSelection();
    if (!text) return;
    lastSelection = text;
    // SPA 导航后失效上下文缓存，下次拉取时重建
    if (location.href !== contextUrl) cachedContext = null;
  }

  document.addEventListener('mouseup', captureSelection, { passive: true });
  document.addEventListener('keyup', captureSelection, { passive: true });
  window.addEventListener('blur', captureSelection, { passive: true });
  window.addEventListener('popstate', function () { cachedContext = null; }, { passive: true });

  // ---------- 上下文提取（惰性 + 按 URL 缓存） ----------
  function getContext() {
    if (cachedContext && contextUrl === location.href) return cachedContext;
    var result;
    try {
      result = window.ContextExtractor
        ? window.ContextExtractor.extractArticle(document)
        : { title: document.title, excerpt: '', method: 'none' };
    } catch (err) {
      result = { title: document.title, excerpt: '', method: 'none' };
    }
    cachedContext = result;
    contextUrl = location.href;
    return result;
  }

  // ---------- 消息通道 ----------
  chrome.runtime.onMessage.addListener(function (message, sender, sendResponse) {
    if (!message || message.type !== 'GET_CONTEXT') return;
    try {
      var selection = readSelection() || lastSelection;
      sendResponse({
        ok: true,
        selection: selection,
        context: getContext(),
        pageUrl: location.href,
        pageTitle: document.title
      });
    } catch (err) {
      sendResponse({ ok: false, error: String((err && err.message) || err) });
    }
  });
})();
