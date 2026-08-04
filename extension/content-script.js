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

  // ---------- 页面大卡片（完整释义展示，v0.2） ----------
  function showLargeCard(text, term) {
    // 防叠加：重复打开前先移除已有卡片
    var existing = document.querySelector('[data-contextsense-card]');
    if (existing && existing.remove) existing.remove();

    var overlay = document.createElement('div');
    overlay.setAttribute('data-contextsense-card', 'true');
    var os = overlay.style;
    os.position = 'fixed';
    os.inset = '0';
    os.zIndex = '2147483646';
    os.background = 'rgba(15, 23, 42, 0.55)';
    os.display = 'flex';
    os.alignItems = 'center';
    os.justifyContent = 'center';
    os.padding = '24px';

    var card = document.createElement('div');
    var cs = card.style;
    cs.maxWidth = '720px';
    cs.width = '100%';
    cs.maxHeight = '82vh';
    cs.overflow = 'auto';
    cs.background = '#ffffff';
    cs.borderRadius = '12px';
    cs.padding = '20px 24px';
    cs.boxShadow = '0 12px 40px rgba(0, 0, 0, 0.3)';
    cs.fontFamily = '-apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif';
    cs.color = '#0f172a';

    var title = document.createElement('div');
    title.textContent = '「' + (term || '术语') + '」完整释义';
    title.style.fontSize = '15px';
    title.style.fontWeight = '700';
    title.style.marginBottom = '10px';

    var body = document.createElement('div');
    body.textContent = text;
    body.style.fontSize = '14px';
    body.style.lineHeight = '1.8';
    body.style.whiteSpace = 'pre-wrap';
    body.style.wordBreak = 'break-word';

    function makeButton(label) {
      var btn = document.createElement('button');
      btn.textContent = label;
      var bs = btn.style;
      bs.padding = '6px 14px';
      bs.border = '1px solid #e2e8f0';
      bs.borderRadius = '8px';
      bs.background = '#ffffff';
      bs.color = '#0f172a';
      bs.fontSize = '13px';
      bs.cursor = 'pointer';
      btn.addEventListener('mouseenter', function () { btn.style.background = '#f1f5f9'; });
      btn.addEventListener('mouseleave', function () { btn.style.background = '#ffffff'; });
      return btn;
    }

    var actions = document.createElement('div');
    actions.style.marginTop = '16px';
    actions.style.display = 'flex';
    actions.style.gap = '8px';
    var copyBtn = makeButton('复制');
    var closeBtn = makeButton('关闭');
    actions.appendChild(copyBtn);
    actions.appendChild(closeBtn);

    card.appendChild(title);
    card.appendChild(body);
    card.appendChild(actions);
    overlay.appendChild(card);
    document.body.appendChild(overlay);

    function remove() {
      overlay.remove();
      document.removeEventListener('keydown', onKey);
    }
    function onKey(e) {
      if (e.key === 'Escape') remove();
    }
    document.addEventListener('keydown', onKey);
    overlay.addEventListener('click', function (e) {
      if (e.target === overlay) remove();
    });
    card.addEventListener('click', function (e) { e.stopPropagation(); });
    closeBtn.addEventListener('click', remove);
    copyBtn.addEventListener('click', function () {
      navigator.clipboard.writeText(text).then(function () {
        copyBtn.textContent = '已复制 ✓';
        setTimeout(function () { copyBtn.textContent = '复制'; }, 1200);
      }).catch(function () {
        var ta = document.createElement('textarea');
        ta.value = text;
        document.body.appendChild(ta);
        ta.select();
        try {
          document.execCommand('copy');
          copyBtn.textContent = '已复制 ✓';
        } catch (e) { /* ignore */ }
        ta.remove();
      });
    });
  }

  // ---------- 消息通道 ----------
  chrome.runtime.onMessage.addListener(function (message, sender, sendResponse) {
    if (!message) return;
    if (message.type === 'GET_CONTEXT') {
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
      return;
    }
    if (message.type === 'SHOW_ANSWER') {
      try {
        showLargeCard(message.text, message.term);
        sendResponse({ ok: true });
      } catch (err) {
        sendResponse({ ok: false, error: String((err && err.message) || err) });
      }
    }
  });
})();
