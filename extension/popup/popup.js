/**
 * 弹窗逻辑。
 *
 * 消息流：
 *   1) 打开弹窗 -> chrome.tabs.query 拿当前标签页 -> 向 content-script 发 GET_CONTEXT 拉取选词与上下文；
 *   2) 模式一：读取 chrome.storage.sync 配置，AI.callAI 直连（异常分类见 libs/ai.js）；
 *   3) 模式二：向 background 发 OPEN_WEB_ASSIST，打开用户选定的 AI 网页版。
 */
(() => {
  'use strict';

  var DEFAULT_CONFIG = {
    apiKey: '',
    baseUrl: 'https://api.deepseek.com',
    model: 'deepseek-chat',
    webTarget: { name: 'deepseek', url: 'https://chat.deepseek.com/' }
  };
  var MAX_PASTE_CHARS = 4000;

  var $ = function (id) { return document.getElementById(id); };

  var els = {
    states: {
      idle: $('state-idle'),
      selected: $('state-selected'),
      loading: $('state-loading'),
      result: $('state-result'),
      error: $('state-error'),
      paste: $('state-paste')
    },
    termText: $('termText'),
    resultText: $('resultText'),
    errorText: $('errorText'),
    pasteArea: $('pasteArea'),
    btnExplain: $('btn-explain'),
    btnTrial: $('btn-trial'),
    btnRetry: $('btn-retry'),
    btnAgain: $('btn-again'),
    btnCopy: $('btn-copy'),
    btnGotoSettings: $('btn-goto-settings'),
    btnSettings: $('btn-settings'),
    btnPasteShow: $('btn-paste-show'),
    btnReopen: $('btn-reopen')
  };

  var activeTab = null;
  var pageContext = null;
  var lastAnswer = '';

  function showState(name) {
    Object.keys(els.states).forEach(function (key) {
      els.states[key].classList.toggle('hidden', key !== name);
    });
  }

  function isUsablePage(tab) {
    return !!tab && typeof tab.url === 'string' && /^https?:\/\//i.test(tab.url);
  }

  function showError(message) {
    els.errorText.textContent = message;
    showState('error');
  }

  function requestContext(tabId) {
    return chrome.tabs.sendMessage(tabId, { type: 'GET_CONTEXT' }).then(function (resp) {
      if (!resp || resp.ok !== true) {
        throw new Error((resp && resp.error) || '页面脚本无响应');
      }
      return resp;
    });
  }

  // 页面在扩展安装前已加载时 content-script 缺失：主动补注入一次（脚本内置幂等保护）
  function ensureContentScript(tabId) {
    return requestContext(tabId).catch(function () {
      return chrome.scripting.executeScript({
        target: { tabId: tabId },
        files: ['libs/readability.js', 'libs/extractor.js', 'content-script.js']
      }).then(function () {
        return requestContext(tabId);
      });
    });
  }

  function init() {
    bindEvents();
    return chrome.tabs.query({ active: true, currentWindow: true }).then(function (tabs) {
      var tab = tabs && tabs[0];
      activeTab = tab;
      if (!isUsablePage(tab)) {
        els.errorText.textContent = '当前页面不支持使用（浏览器内置页或商店页）。请在普通网页上选中术语后使用。';
        showState('error');
        return;
      }
      return ensureContentScript(tab.id).then(function (ctx) {
        pageContext = ctx;
        if (ctx.selection) {
          els.termText.textContent = ctx.selection;
          showState('selected');
        } else {
          showState('idle');
        }
      }).catch(function () {
        showError('无法连接到页面脚本，请刷新页面后重试。');
      });
    });
  }

  function explain() {
    if (!pageContext || !pageContext.selection) {
      showState('idle');
      return;
    }
    return chrome.storage.sync.get(DEFAULT_CONFIG).then(function (config) {
      if (!config.apiKey) {
        els.errorText.textContent = '尚未配置 API Key。请前往设置页填写，或使用「免费试用」。';
        showState('error');
        return;
      }
      showState('loading');
      return AI.callAI({
        apiKey: config.apiKey,
        baseUrl: config.baseUrl,
        model: config.model,
        term: pageContext.selection,
        context: pageContext.context
      }).then(function (answer) {
        lastAnswer = answer;
        els.resultText.textContent = answer;
        showState('result');
      }).catch(function (err) {
        showError((err && err.message) || '出错了，请重试。');
      });
    });
  }

  function startTrial() {
    if (!pageContext || !pageContext.selection) {
      showState('idle');
      return;
    }
    return chrome.storage.sync.get(DEFAULT_CONFIG).then(function (config) {
      var target = (config.webTarget && config.webTarget.url) || DEFAULT_CONFIG.webTarget.url;
      var prompt = AI.buildUserPrompt(pageContext.selection, pageContext.context);
      return chrome.runtime.sendMessage({ type: 'OPEN_WEB_ASSIST', url: target, prompt: prompt })
        .then(function () {
          // 新标签页激活后弹窗会自动关闭；页面内会显示操作提示浮层
          showState('paste');
        })
        .catch(function (err) {
          showError('打开 AI 网页版失败：' + ((err && err.message) || err));
        });
    });
  }

  function copyResult() {
    if (!lastAnswer) return;
    return navigator.clipboard.writeText(lastAnswer).catch(function () {
      // 降级复制（旧版 API）
      var ta = document.createElement('textarea');
      ta.value = lastAnswer;
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand('copy'); } catch (e) { /* ignore */ }
      ta.remove();
    }).then(function () {
      var label = els.btnCopy.textContent;
      els.btnCopy.textContent = '已复制 ✓';
      setTimeout(function () { els.btnCopy.textContent = label; }, 1200);
    });
  }

  function showPastedAnswer() {
    var text = els.pasteArea.value.trim();
    if (!text) {
      els.pasteArea.focus();
      return;
    }
    lastAnswer = text.length > MAX_PASTE_CHARS ? text.slice(0, MAX_PASTE_CHARS) + '…' : text;
    els.resultText.textContent = lastAnswer;
    showState('result');
  }

  function openOptions() {
    chrome.runtime.openOptionsPage();
  }

  function bindEvents() {
    els.btnExplain.addEventListener('click', explain);
    els.btnTrial.addEventListener('click', startTrial);
    els.btnRetry.addEventListener('click', init);
    els.btnAgain.addEventListener('click', init);
    els.btnCopy.addEventListener('click', copyResult);
    els.btnGotoSettings.addEventListener('click', openOptions);
    els.btnSettings.addEventListener('click', openOptions);
    els.btnPasteShow.addEventListener('click', showPastedAnswer);
    els.btnReopen.addEventListener('click', startTrial);
  }

  init();
})();
