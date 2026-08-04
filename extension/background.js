/**
 * Service Worker（后台常驻）。
 *
 * 职责：
 *   1) 接收 popup 的 OPEN_WEB_ASSIST 消息；
 *   2) 新建标签页打开用户选定的 AI 网页版；
 *   3) 页面加载完成后注入填充脚本（仅填输入框 + 高亮发送按钮）；
 *   4) 注册右键菜单，接收 content-script 的 POPOVER_EXPLAIN，流式回传释义。
 *
 * 模式二红线：填充脚本严禁自动触发 click，避免触发风控。
 */
importScripts('libs/ai.js');

(() => {
  'use strict';

  var DEFAULT_WEB_URL = 'https://chat.deepseek.com/';
  var MAX_RETRIES = 12;       // SPA 页面 textarea 延迟出现时的最大注入尝试次数
  var RETRY_DELAY_MS = 1500;  // 注入间隔
  var pendingJobs = new Map(); // tabId -> { prompt, attempts }

  var POPOVER_MENU_ID = 'contextsense-explain';
  var DEFAULT_CONFIG = {
    apiKey: '',
    baseUrl: 'https://api.deepseek.com',
    model: 'deepseek-chat',
    timeoutSeconds: 10,
    explainMode: 'casual'
  };

  // popup -> background：打开 AI 网页版并半自动填充
  chrome.runtime.onMessage.addListener(function (message, sender, sendResponse) {
    if (!message) return;
    if (message.type === 'OPEN_WEB_ASSIST') {
      openWebAssist(message.url, message.prompt)
        .then(function () { sendResponse({ ok: true }); })
        .catch(function (err) {
          sendResponse({ ok: false, error: String((err && err.message) || err) });
        });
      return true; // 异步响应
    }
    if (message.type === 'POPOVER_EXPLAIN') {
      // content-script -> background：请求流式释义（长连接由 POPOVER_* 消息回传）
      var tabId = (sender.tab && sender.tab.id) || message.tabId;
      if (tabId) handlePopoverExplain(tabId, message);
      sendResponse({ ok: true });
      return false;
    }
    if (message.type === 'OPEN_OPTIONS') {
      chrome.runtime.openOptionsPage();
      sendResponse({ ok: true });
    }
  });

  // ---------- 右键菜单（v0.3） ----------
  chrome.runtime.onInstalled.addListener(function () {
    try {
      chrome.contextMenus.create({
        id: POPOVER_MENU_ID,
        title: 'ContextSense 解释该术语',
        contexts: ['selection']
      });
    } catch (err) {
      // 菜单已存在时忽略
    }
  });

  chrome.contextMenus.onClicked.addListener(function (info, tab) {
    if (!info || info.menuItemId !== POPOVER_MENU_ID || !tab || !tab.id) return;
    ensurePopover(tab.id);
  });

  // 老页面未注入 content-script 时补注入后重试
  function ensurePopover(tabId) {
    chrome.tabs.sendMessage(tabId, { type: 'SHOW_POPOVER' }).catch(function () {
      return chrome.scripting.executeScript({
        target: { tabId: tabId },
        files: ['libs/readability.js', 'libs/extractor.js', 'libs/popover.js', 'content-script.js']
      }).then(function () {
        return chrome.tabs.sendMessage(tabId, { type: 'SHOW_POPOVER' });
      });
    });
  }

  // 流式中继：POPOVER_EXPLAIN -> AI.callAIStream -> POPOVER_STREAM / POPOVER_DONE / POPOVER_ERROR
  function handlePopoverExplain(tabId, message) {
    return chrome.storage.sync.get(DEFAULT_CONFIG).then(function (config) {
      if (!config.apiKey) {
        return chrome.tabs.sendMessage(tabId, {
          type: 'POPOVER_ERROR',
          requestId: message.requestId,
          message: '尚未配置 API Key，请前往设置页填写。'
        });
      }
      return AI.callAIStream({
        apiKey: config.apiKey,
        baseUrl: config.baseUrl,
        model: config.model,
        mode: config.explainMode,
        term: message.selection,
        context: message.context,
        timeoutMs: (Number(config.timeoutSeconds) || 10) * 1000
      }, function (delta) {
        chrome.tabs.sendMessage(tabId, {
          type: 'POPOVER_STREAM',
          requestId: message.requestId,
          delta: delta
        });
      }).then(function (result) {
        return accumulateTokens(result.usage).then(function () {
          return chrome.tabs.sendMessage(tabId, {
            type: 'POPOVER_DONE',
            requestId: message.requestId,
            content: result.content,
            usage: result.usage
          });
        });
      }).catch(function (err) {
        return chrome.tabs.sendMessage(tabId, {
          type: 'POPOVER_ERROR',
          requestId: message.requestId,
          message: (err && err.message) || '出错了，请重试。'
        });
      });
    });
  }

  function accumulateTokens(usage) {
    if (!usage) return Promise.resolve();
    return chrome.storage.local
      .get({ tokenStats: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 } })
      .then(function (data) {
        var next = AI.accumulateUsage(data.tokenStats, usage);
        return chrome.storage.local.set({ tokenStats: next });
      });
  }

  function openWebAssist(url, prompt) {
    var target = (typeof url === 'string' && /^https:\/\//i.test(url)) ? url : DEFAULT_WEB_URL;
    return chrome.tabs.create({ url: target, active: true }).then(function (tab) {
      pendingJobs.set(tab.id, { prompt: prompt || '', attempts: 0 });
    });
  }

  chrome.tabs.onUpdated.addListener(function (tabId, changeInfo) {
    if (changeInfo.status !== 'complete' || !pendingJobs.has(tabId)) return;
    injectFiller(tabId);
  });

  chrome.tabs.onRemoved.addListener(function (tabId) {
    pendingJobs.delete(tabId);
  });

  function injectFiller(tabId) {
    var job = pendingJobs.get(tabId);
    if (!job) return;
    chrome.scripting
      .executeScript({ target: { tabId: tabId }, func: fillAndHighlight, args: [job.prompt] })
      .then(function (results) {
        var filled = results && results[0] && results[0].result === true;
        if (filled || job.attempts >= MAX_RETRIES) {
          pendingJobs.delete(tabId);
        } else {
          job.attempts += 1;
          setTimeout(function () { injectFiller(tabId); }, RETRY_DELAY_MS);
        }
      })
      .catch(function () {
        if (job.attempts >= MAX_RETRIES) {
          pendingJobs.delete(tabId);
        } else {
          job.attempts += 1;
          setTimeout(function () { injectFiller(tabId); }, RETRY_DELAY_MS);
        }
      });
  }

  /**
   * 注入到 AI 网页版页面的辅助函数（函数体独立运行于页面上下文）。
   * 仅做：定位输入框 -> 填充文本 -> 派发 input 事件 -> 高亮发送按钮。
   * 严禁自动触发 click。
   */
  function fillAndHighlight(prompt) {
    'use strict';
    var MAX_WAIT_MS = 12000;
    var startedAt = Date.now();

    function visible(el) {
      if (!el || !el.getBoundingClientRect) return false;
      var rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return false;
      var style = window.getComputedStyle(el);
      return style.display !== 'none' && style.visibility !== 'hidden' && style.opacity !== '0';
    }

    function findTextarea() {
      var all = Array.prototype.slice.call(document.querySelectorAll('textarea'));
      var shown = all.filter(visible);
      if (shown.length === 0) return null;
      var keywords = ['发送', '输入', '提问', '内容', 'message', 'send', 'ask', 'chat', 'prompt'];
      for (var i = 0; i < shown.length; i++) {
        var el = shown[i];
        var ph = (el.getAttribute && el.getAttribute('placeholder')) || '';
        var cls = (typeof el.className === 'string' ? el.className : '') || '';
        var hit = keywords.some(function (k) {
          return ph.toLowerCase().indexOf(k.toLowerCase()) >= 0 ||
                 cls.toLowerCase().indexOf(k.toLowerCase()) >= 0;
        });
        if (hit) return el;
      }
      // 兜底：最大的可见输入框
      return shown.sort(function (a, b) {
        var ra = a.getBoundingClientRect();
        var rb = b.getBoundingClientRect();
        return (rb.width * rb.height) - (ra.width * ra.height);
      })[0];
    }

    // 用原生 setter 赋值并派发 input 事件，兼容 React 受控组件
    function setNativeValue(el, value) {
      var proto = (el instanceof HTMLTextAreaElement)
        ? HTMLTextAreaElement.prototype
        : HTMLInputElement.prototype;
      var desc = proto && Object.getOwnPropertyDescriptor(proto, 'value');
      if (desc && desc.set) {
        desc.set.call(el, value);
      } else {
        el.value = value;
      }
      el.dispatchEvent(new Event('input', { bubbles: true }));
    }

    function findSendButton(textarea) {
      var keywords = ['发送', '提问', '提交', 'send', 'submit', 'ask', 'generate'];
      var nodes = document.querySelectorAll('button, [role="button"], [data-testid], [aria-label]');
      var buttons = Array.prototype.slice.call(nodes).filter(function (b) {
        var label = '';
        if (b.getAttribute) {
          label += (b.getAttribute('aria-label') || '') + ' ';
          label += (b.getAttribute('data-testid') || '') + ' ';
        }
        label += (b.textContent || '');
        var cls = (typeof b.className === 'string' ? b.className : '') || '';
        var text = (label + ' ' + cls).toLowerCase();
        return keywords.some(function (k) { return text.indexOf(k.toLowerCase()) >= 0; });
      }).filter(visible);

      if (buttons.length > 0) return buttons[0];

      // 兜底：输入框附近（上下 120px 内）的可见按钮
      if (textarea) {
        var r1 = textarea.getBoundingClientRect();
        var near = Array.prototype.slice.call(nodes).filter(visible).filter(function (b) {
          var r2 = b.getBoundingClientRect();
          return Math.abs(r1.bottom - r2.top) < 120 || Math.abs(r1.top - r2.bottom) < 120;
        });
        if (near.length > 0) return near[0];
      }
      return null;
    }

    function showToast(text) {
      var toast = document.createElement('div');
      toast.setAttribute('data-contextsense-toast', 'true');
      var style = toast.style;
      style.position = 'fixed';
      style.zIndex = '2147483647';
      style.top = '16px';
      style.left = '50%';
      style.transform = 'translateX(-50%)';
      style.maxWidth = '90vw';
      style.padding = '12px 16px';
      style.borderRadius = '10px';
      style.fontFamily = 'system-ui, -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif';
      style.fontSize = '14px';
      style.lineHeight = '1.5';
      style.color = '#fff';
      style.background = 'rgba(17, 24, 39, 0.92)';
      style.boxShadow = '0 4px 16px rgba(0, 0, 0, 0.25)';
      style.textAlign = 'center';
      toast.textContent = text;

      var close = document.createElement('button');
      close.textContent = '知道了';
      var cs = close.style;
      cs.marginLeft = '12px';
      cs.padding = '2px 10px';
      cs.borderRadius = '6px';
      cs.border = 'none';
      cs.cursor = 'pointer';
      cs.background = 'rgba(255, 255, 255, 0.2)';
      cs.color = '#fff';
      close.addEventListener('click', function () { toast.remove(); });
      toast.appendChild(close);

      document.body.appendChild(toast);
      setTimeout(function () { toast.remove(); }, 15000);
    }

    function tryFill() {
      var textarea = findTextarea();
      if (!textarea) return false;

      if (prompt) {
        setNativeValue(textarea, prompt);
        textarea.focus();
        textarea.scrollIntoView({ block: 'center', behavior: 'smooth' });
      }

      var sendBtn = findSendButton(textarea);
      if (sendBtn) {
        sendBtn.setAttribute('data-contextsense-highlighted', 'true');
        var originalOutline = sendBtn.style.outline;
        sendBtn.style.outline = '3px solid #4f6ef7';
        sendBtn.style.outlineOffset = '2px';
        sendBtn.style.borderRadius = '6px';
        setTimeout(function () {
          if (sendBtn.getAttribute('data-contextsense-highlighted') === 'true') {
            sendBtn.style.outline = originalOutline;
          }
        }, 20000);
      }

      showToast('ContextSense：已帮您填入问题，请手动点击发送按钮；收到回复后复制内容，回到扩展弹窗粘贴。');
      return true;
    }

    if (tryFill()) return true;

    // SPA 页面输入框延迟出现：轮询等待（仍只填充与高亮）
    return new Promise(function (resolve) {
      var timer = setInterval(function () {
        if (tryFill()) {
          clearInterval(timer);
          resolve(true);
        } else if (Date.now() - startedAt > MAX_WAIT_MS) {
          clearInterval(timer);
          resolve(false);
        }
      }, 800);
    });
  }

  // 暴露给 E2E 测试（Service Worker 全局不可被网页访问，无安全影响）
  globalThis.fillAndHighlight = fillAndHighlight;
})();
