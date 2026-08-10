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

  document.addEventListener('mouseup', function (e) {
    captureSelection();
    if (!popover) return;
    if (popover.el.contains(e.target)) return; // 浮层内部交互不处理
    var sel = readSelection();
    if (!sel) {
      hidePopover(); // 点击空白清除选区 -> 关闭浮层
      return;
    }
    positionPopover(true); // 重选词 -> 重新定位并锁定方向
    if (sel !== popover.term) requestExplain(); // 选词变化 -> 重新请求
  }, { passive: true });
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

  // ---------- Markdown 渲染（v0.4） ----------
  function renderMd(text) {
    if (window.ContextMD && window.ContextMD.render) return window.ContextMD.render(text);
    return String(text || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  var MD_STYLE_ID = 'contextsense-md-style';
  function ensureMdStyle() {
    if (document.getElementById(MD_STYLE_ID)) return;
    var st = document.createElement('style');
    st.id = MD_STYLE_ID;
    st.textContent = '.md-body{line-height:1.7;word-break:break-word}' +
      '.md-body h1,.md-body h2,.md-body h3{font-size:14px;margin:8px 0 4px}' +
      '.md-body h4,.md-body h5,.md-body h6{font-size:13px;margin:6px 0 4px}' +
      '.md-body p{margin:6px 0}' +
      '.md-body ul,.md-body ol{margin:6px 0;padding-left:20px}' +
      '.md-body li{margin:2px 0}' +
      '.md-body code{background:#f1f5f9;padding:1px 4px;border-radius:4px;font-size:12px}' +
      '.md-body pre{background:#0f172a;color:#e2e8f0;padding:10px;border-radius:8px;overflow-x:auto;margin:8px 0}' +
      '.md-body pre code{background:none;color:inherit;padding:0}' +
      '.md-body blockquote{border-left:3px solid #cbd5e1;margin:6px 0;padding:2px 10px;color:#475569}' +
      '.md-body a{color:#4f6ef7}' +
      '.md-body hr{border:none;border-top:1px solid #e2e8f0;margin:10px 0}';
    document.head.appendChild(st);
  }

  // ---------- 右键菜单浮层（v0.3） ----------
  var POPOVER_WIDTH = 360;
  var POPOVER_MAX_HEIGHT_RATIO = 0.6;
  var LONG_RESULT_THRESHOLD = 350;
  var popover = null;
  var popoverSeq = 0;

  function getSelectionRect() {
    try {
      var sel = window.getSelection();
      if (!sel || sel.rangeCount === 0 || !sel.toString().trim()) return null;
      var rect = sel.getRangeAt(0).getBoundingClientRect();
      if (!rect || (rect.width === 0 && rect.height === 0)) {
        var node = sel.anchorNode;
        if (node && node.getBoundingClientRect) return node.getBoundingClientRect();
        return null;
      }
      return rect;
    } catch (err) {
      return null;
    }
  }

  function createPopover() {
    var el = document.createElement('div');
    el.setAttribute('data-contextsense-popover', 'true');
    var st = el.style;
    st.position = 'fixed';
    st.zIndex = '2147483645';
    st.width = POPOVER_WIDTH + 'px';
    st.maxWidth = 'calc(100vw - 16px)';
    st.maxHeight = Math.round(window.innerHeight * POPOVER_MAX_HEIGHT_RATIO) + 'px';
    st.display = 'flex';
    st.flexDirection = 'column';
    st.overflow = 'hidden';
    st.background = '#ffffff';
    st.border = '1px solid #e2e8f0';
    st.borderRadius = '12px';
    st.boxShadow = '0 8px 30px rgba(0, 0, 0, 0.18)';
    st.fontFamily = '-apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif';
    st.color = '#0f172a';
    st.fontSize = '13px';

    var header = document.createElement('div');
    header.style.display = 'flex';
    header.style.alignItems = 'center';
    header.style.justifyContent = 'space-between';
    header.style.padding = '8px 12px';
    header.style.borderBottom = '1px solid #e2e8f0';
    header.style.flexShrink = '0';

    var title = document.createElement('span');
    title.textContent = 'ContextSense';
    title.style.fontWeight = '700';
    title.style.fontSize = '13px';

    var closeBtn = document.createElement('button');
    closeBtn.textContent = '✕';
    var cbs = closeBtn.style;
    cbs.border = 'none';
    cbs.background = 'none';
    cbs.cursor = 'pointer';
    cbs.color = '#64748b';
    cbs.fontSize = '14px';
    cbs.padding = '2px 6px';
    cbs.borderRadius = '6px';
    closeBtn.addEventListener('mouseenter', function () { closeBtn.style.background = '#f1f5f9'; });
    closeBtn.addEventListener('mouseleave', function () { closeBtn.style.background = 'none'; });

    header.appendChild(title);
    header.appendChild(closeBtn);

    var body = document.createElement('div');
    body.className = 'md-body';
    body.style.padding = '10px 12px';
    body.style.overflowY = 'auto';
    body.style.wordBreak = 'break-word';
    body.style.lineHeight = '1.7';
    body.style.flex = '1';
    body.textContent = '正在思考…';

    var usageLine = document.createElement('div');
    usageLine.style.padding = '0 12px';
    usageLine.style.fontSize = '11px';
    usageLine.style.color = '#64748b';
    usageLine.style.flexShrink = '0';

    function makeActionBtn(label) {
      var btn = document.createElement('button');
      btn.textContent = label;
      var bs = btn.style;
      bs.padding = '5px 12px';
      bs.border = '1px solid #e2e8f0';
      bs.borderRadius = '8px';
      bs.background = '#ffffff';
      bs.color = '#0f172a';
      bs.fontSize = '12px';
      bs.cursor = 'pointer';
      bs.flex = '1';
      btn.addEventListener('mouseenter', function () { btn.style.background = '#f1f5f9'; });
      btn.addEventListener('mouseleave', function () { btn.style.background = '#ffffff'; });
      return btn;
    }

    var copyBtn = makeActionBtn('复制');
    var fullBtn = makeActionBtn('在页面查看完整释义');
    var retryBtn = makeActionBtn('重试');
    var settingsBtn = makeActionBtn('前往设置');

    var actions = document.createElement('div');
    actions.style.display = 'flex';
    actions.style.gap = '8px';
    actions.style.padding = '8px 12px 10px';
    actions.style.flexShrink = '0';
    actions.appendChild(copyBtn);
    actions.appendChild(fullBtn);
    actions.appendChild(retryBtn);
    actions.appendChild(settingsBtn);

    el.appendChild(header);
    el.appendChild(body);
    el.appendChild(usageLine);
    el.appendChild(actions);
    document.body.appendChild(el);

    return {
      el: el,
      body: body,
      usageLine: usageLine,
      copyBtn: copyBtn,
      fullBtn: fullBtn,
      retryBtn: retryBtn,
      settingsBtn: settingsBtn,
      closeBtn: closeBtn,
      term: '',
      requestId: '',
      state: 'idle',
      placement: '',
      content: ''
    };
  }

  function hidePopover() {
    stopPopoverFollow();
    if (!popover) return;
    popover.el.remove();
    popover = null;
    document.removeEventListener('keydown', onPopoverKey);
  }

  function onPopoverKey(e) {
    if (e.key === 'Escape') hidePopover();
  }

  function positionPopover(clamp) {
    if (!popover) return;
    var rect = getSelectionRect();
    if (!rect) return;
    var size = {
      width: POPOVER_WIDTH,
      height: Math.round(window.innerHeight * POPOVER_MAX_HEIGHT_RATIO)
    };
    var pos;
    var follow = !clamp;
    if (window.ContextPopover && window.ContextPopover.computePopoverPosition) {
      if (follow) {
        // 滚动跟随：按打开时锁定的方向跟随选区，不 clamp（选区滚出视口时浮层一起滚出）
        var gap = (window.ContextPopover.GAP != null) ? window.ContextPopover.GAP : 8;
        if (popover.placement === 'above') {
          pos = { top: rect.top - gap - size.height, left: rect.left, placement: 'above' };
        } else {
          pos = { top: rect.bottom + gap, left: rect.left, placement: 'below' };
        }
      } else {
        pos = window.ContextPopover.computePopoverPosition(
          rect,
          { width: window.innerWidth, height: window.innerHeight },
          size
        );
        popover.placement = pos.placement;
      }
    } else {
      pos = { top: rect.bottom + 8, left: rect.left, placement: 'below' };
      if (!follow) popover.placement = 'below';
    }
    if (!follow) {
      // 初始定位兜底 clamp：浮层始终完整落在视口内（任务3）
      var vw = window.innerWidth;
      var vh = window.innerHeight;
      pos.top = Math.min(Math.max(pos.top, 8), Math.max(8, vh - size.height - 8));
      pos.left = Math.min(Math.max(pos.left, 8), Math.max(8, vw - size.width - 8));
    }
    popover.el.style.top = pos.top + 'px';
    popover.el.style.left = pos.left + 'px';
  }

  // ---------- 滚动跟随（任务3）：浮层打开期间监听 scroll/resize，rAF 节流重定位 ----------
  // 选区滚出视口时浮层被 clamp 到视口边缘贴边停留，不自动关闭，由用户手动关闭（L4 反馈）。
  var popoverRaf = 0;
  var popoverFollowHandler = null;

  function startPopoverFollow() {
    if (popoverFollowHandler) return;
    popoverFollowHandler = function () {
      if (popoverRaf) return;
      popoverRaf = requestAnimationFrame(function () {
        popoverRaf = 0;
        if (!popover) return;
        var rect = getSelectionRect();
        if (!rect) return; // 选区已失效：保持当前位置
        positionPopover(false);
      });
    };
    // capture 阶段可捕获任意嵌套滚动容器的 scroll（scroll 不冒泡）
    window.addEventListener('scroll', popoverFollowHandler, { capture: true, passive: true });
    window.addEventListener('resize', popoverFollowHandler, { passive: true });
  }

  function stopPopoverFollow() {
    if (!popoverFollowHandler) return;
    window.removeEventListener('scroll', popoverFollowHandler, { capture: true });
    window.removeEventListener('resize', popoverFollowHandler);
    popoverFollowHandler = null;
    if (popoverRaf) {
      cancelAnimationFrame(popoverRaf);
      popoverRaf = 0;
    }
  }

  function updatePopoverActions() {
    var isDone = popover.state === 'done';
    var isError = popover.state === 'error';
    var long = popover.state === 'done' && popover.content.length > LONG_RESULT_THRESHOLD;
    popover.copyBtn.style.display = isDone ? '' : 'none';
    popover.fullBtn.style.display = long ? '' : 'none';
    popover.retryBtn.style.display = isError ? '' : 'none';
    popover.settingsBtn.style.display = isError && popover.body.textContent.indexOf('设置') >= 0 ? '' : 'none';
  }

  function showPopoverError(message) {
    if (!popover) return;
    popover.state = 'error';
    popover.body.textContent = message;
    popover.usageLine.textContent = '';
    updatePopoverActions();
  }

  function requestExplain() {
    var sel = readSelection();
    if (!sel || !popover) return;
    popover.term = sel;
    popover.requestId = String(++popoverSeq);
    popover.state = 'streaming';
    popover.content = '';
    popover.body.textContent = '正在思考…';
    popover.usageLine.textContent = '';
    updatePopoverActions();
    var reqId = popover.requestId;
    chrome.runtime.sendMessage({
      type: 'POPOVER_EXPLAIN',
      requestId: reqId,
      selection: sel,
      context: getContext()
    }).catch(function () {
      if (popover && popover.requestId === reqId) {
        showPopoverError('无法连接扩展后台，请刷新页面后重试。');
      }
    });
  }

  function copyPopoverContent() {
    if (!popover || !popover.content) return;
    navigator.clipboard.writeText(popover.content).catch(function () {
      var ta = document.createElement('textarea');
      ta.value = popover.content;
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand('copy'); } catch (e) { /* ignore */ }
      ta.remove();
    }).then(function () {
      var label = popover.copyBtn.textContent;
      popover.copyBtn.textContent = '已复制 ✓';
      setTimeout(function () { popover.copyBtn.textContent = label; }, 1200);
    });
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

    ensureMdStyle();
    var body = document.createElement('div');
    body.className = 'md-body';
    body.innerHTML = renderMd(text);
    body.style.fontSize = '14px';
    body.style.lineHeight = '1.8';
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
      return;
    }
    if (message.type === 'SHOW_POPOVER') {
      try {
        var current = readSelection();
        if (!current) {
          sendResponse({ ok: false, reason: 'no-selection' });
          return;
        }
        if (!popover) {
          ensureMdStyle();
          popover = createPopover();
          popover.closeBtn.addEventListener('click', hidePopover);
          popover.copyBtn.addEventListener('click', copyPopoverContent);
          popover.fullBtn.addEventListener('click', function () {
            showLargeCard(popover.content, popover.term);
          });
          popover.retryBtn.addEventListener('click', requestExplain);
          popover.settingsBtn.addEventListener('click', function () {
            chrome.runtime.sendMessage({ type: 'OPEN_OPTIONS' });
          });
          document.addEventListener('keydown', onPopoverKey);
        }
        startPopoverFollow();
        positionPopover(true);
        if (!popover.term || current !== popover.term) requestExplain();
        sendResponse({ ok: true, selection: current });
      } catch (err) {
        sendResponse({ ok: false, error: String((err && err.message) || err) });
      }
      return;
    }
    if (message.type === 'POPOVER_STREAM') {
      if (popover && message.requestId === popover.requestId && popover.state === 'streaming') {
        popover.content += message.delta;
        popover.body.innerHTML = renderMd(popover.content);
        popover.body.scrollTop = popover.body.scrollHeight;
      }
      return;
    }
    if (message.type === 'POPOVER_DONE') {
      if (popover && message.requestId === popover.requestId) {
        popover.state = 'done';
        popover.content = message.content;
        popover.body.innerHTML = renderMd(message.content);
        popover.usageLine.textContent = message.usage
          ? '本次 token：' + message.usage.total_tokens +
            '（输入 ' + message.usage.prompt_tokens + ' · 输出 ' + message.usage.completion_tokens + '）'
          : '';
        updatePopoverActions();
      }
      return;
    }
    if (message.type === 'POPOVER_ERROR') {
      if (popover && message.requestId === popover.requestId) {
        showPopoverError(message.message);
      }
    }
  });
})();
