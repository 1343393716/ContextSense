/**
 * 弹窗逻辑（v0.2）：
 *   - 顶部「模式一 / 模式二」标签页切换，两种模式状态独立
 *   - 模式一：流式逐字渲染释义；展示本次/累计 token；结果过长时可在页面打开完整大卡片
 *   - 模式二：免费试用（打开 AI 网页版 + 半自动填充）与回答粘贴
 *
 * 消息契约：
 *   content-script <- GET_CONTEXT（拉取选词+上下文）
 *   content-script <- SHOW_ANSWER（在内容页展示完整释义大卡片）
 *   background     <- OPEN_WEB_ASSIST（打开 AI 网页版）
 */
(() => {
  'use strict';

  var DEFAULT_CONFIG = {
    apiKey: '',
    baseUrl: 'https://api.deepseek.com',
    model: 'deepseek-chat',
    timeoutSeconds: 10,
    explainMode: 'casual',
    webTarget: { name: 'deepseek', url: 'https://chat.deepseek.com/' }
  };
  var LONG_RESULT_THRESHOLD = 350; // 释义超过该长度时提供「在页面查看完整释义」
  var MAX_PASTE_CHARS = 4000;
  var SECTION_LABELS = ['全称', '含义', '示例', '补充']; // 四段式标签（任务1）

  var $ = function (id) { return document.getElementById(id); };

  function renderMd(text) {
    if (window.ContextMD && window.ContextMD.render) return window.ContextMD.render(text);
    // 兜底：md.js 未加载时仅做 HTML 转义
    return String(text || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  // 任务1：按 h2 标题切段并用 <section data-section> 包装，供四段式标签定位高亮
  function sectionizeAnswer(mdText) {
    var html = renderMd(mdText);
    if (!window.ContextMD || !window.ContextMD.splitSections) return html;
    var sections = window.ContextMD.splitSections(html, SECTION_LABELS);
    if (!sections.length) return html;
    return sections.map(function (s) {
      return '<section class="detail-section"' + (s.label ? ' data-section="' + s.label + '"' : '') + '>' + s.html + '</section>';
    }).join('');
  }

  var highlightSection = null;

  function clearHighlight() {
    highlightSection = null;
    var tags = els.detailTags.querySelectorAll('.detail-tag.highlighted');
    for (var i = 0; i < tags.length; i++) tags[i].classList.remove('highlighted');
  }

  function setTagActive(label, active) {
    var tags = els.detailTags.querySelectorAll('.detail-tag');
    for (var i = 0; i < tags.length; i++) {
      tags[i].classList.toggle('highlighted', active && tags[i].textContent.trim() === label);
    }
  }

  function toggleHighlight(label) {
    var section = els.resultText.querySelector('section[data-section="' + label + '"]');
    if (!section) {
      els.resultWarn.textContent = '未找到「' + label + '」对应段落，请尝试重新获取解释。';
      els.resultWarn.classList.remove('hidden');
      return;
    }
    els.resultWarn.textContent = '';
    els.resultWarn.classList.add('hidden');
    if (highlightSection === label) {
      section.classList.remove('detail-highlight');
      setTagActive(label, false);
      highlightSection = null;
      return;
    }
    var prev = els.resultText.querySelector('section.detail-highlight');
    if (prev) prev.classList.remove('detail-highlight');
    section.classList.add('detail-highlight');
    section.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    setTagActive(label, true);
    highlightSection = label;
  }

  function bindDetailTags() {
    els.detailTags.addEventListener('click', function (e) {
      var tag = e.target.closest ? e.target.closest('.detail-tag') : null;
      if (!tag) return;
      toggleHighlight(tag.textContent.trim());
    });
  }

  var els = {
    tabMode1: $('tab-mode1'),
    tabMode2: $('tab-mode2'),
    paneMode1: $('pane-mode1'),
    paneMode2: $('pane-mode2'),
    modeCasual: $('mode-casual'),
    modeProfessional: $('mode-professional'),
    detailTags: $('detailTags'),
    termInput: $('termInput'),
    statusText: $('m1-status-text'),
    termText2: $('termText2'),
    resultText: $('resultText'),
    usageLine: $('usageLine'),
    resultWarn: $('resultWarn'),
    streamArea: $('m1-stream'),
    errorText1: $('errorText1'),
    errorText2: $('errorText2'),
    pasteArea: $('pasteArea'),
    btnExplain: $('btn-explain'),
    btnTrial: $('btn-trial'),
    btnRetry: $('btn-retry'),
    btnRetry2: $('btn-retry2'),
    btnAgain: $('btn-again'),
    btnCopy: $('btn-copy'),
    btnOpenPage: $('btn-open-page'),
    btnGotoSettings: $('btn-goto-settings'),
    btnGotoSettings2: $('btn-goto-settings2'),
    btnSettings: $('btn-settings'),
    btnPasteShow: $('btn-paste-show'),
    btnReopen: $('btn-reopen')
  };

  var PANES = {
    mode1: {
      pane: els.paneMode1,
      states: {
        idle: $('m1-status'),
        loading: $('m1-loading'),
        result: $('m1-result'),
        error: $('m1-error')
      }
    },
    mode2: {
      pane: els.paneMode2,
      states: {
        idle: $('m2-idle'),
        selected: $('m2-selected'),
        paste: $('m2-paste'),
        error: $('m2-error')
      }
    }
  };

  var activeTab = null;
  var pageContext = null;
  var lastAnswer = '';
  var lastTerm = '';
  var activeMode = 'mode1';

  // ---------- 视图 ----------
  function showState(mode, name) {
    var pane = PANES[mode];
    Object.keys(pane.states).forEach(function (key) {
      pane.states[key].classList.toggle('hidden', key !== name);
    });
  }

  function switchMode(mode) {
    activeMode = mode;
    els.tabMode1.classList.toggle('active', mode === 'mode1');
    els.tabMode2.classList.toggle('active', mode === 'mode2');
    els.tabMode1.setAttribute('aria-selected', mode === 'mode1' ? 'true' : 'false');
    els.tabMode2.setAttribute('aria-selected', mode === 'mode2' ? 'true' : 'false');
    els.paneMode1.classList.toggle('hidden', mode !== 'mode1');
    els.paneMode2.classList.toggle('hidden', mode !== 'mode2');
    renderForMode(mode);
  }

  function renderForMode(mode) {
    if (!pageContext) return;
    if (mode === 'mode1') {
      if (!els.termInput.value) els.termInput.value = pageContext.selection || '';
      els.statusText.textContent = pageContext.selection
        ? '已读取页面选词，可直接获取解释'
        : '先在网页上选中一个术语，或直接输入后获取解释';
      showState('mode1', 'idle');
    } else {
      els.termText2.textContent = pageContext.selection;
      showState('mode2', pageContext.selection ? 'selected' : 'idle');
    }
  }

  function showError(mode, message) {
    if (mode === 'mode1') els.errorText1.textContent = message;
    else els.errorText2.textContent = message;
    showState(mode, 'error');
  }

  function isUsablePage(tab) {
    return !!tab && typeof tab.url === 'string' && /^https?:\/\//i.test(tab.url);
  }

  // ---------- 消息 ----------
  function requestContext(tabId) {
    return chrome.tabs.sendMessage(tabId, { type: 'GET_CONTEXT' }).then(function (resp) {
      if (!resp || resp.ok !== true) {
        throw new Error((resp && resp.error) || '页面脚本无响应');
      }
      return resp;
    });
  }

  function ensureContentScript(tabId) {
    return requestContext(tabId).catch(function () {
      return chrome.scripting.executeScript({
        target: { tabId: tabId },
        files: ['libs/readability.js', 'libs/extractor.js', 'libs/popover.js', 'libs/md.js', 'content-script.js']
      }).then(function () {
        return requestContext(tabId);
      });
    });
  }

  // ---------- 解释模式（非专业/专业） ----------
  function applyExplainMode(mode) {
    var isProfessional = mode === 'professional';
    els.modeCasual.checked = !isProfessional;
    els.modeProfessional.checked = isProfessional;
    els.detailTags.classList.toggle('hidden', !isProfessional);
  }

  function bindExplainMode() {
    [els.modeCasual, els.modeProfessional].forEach(function (radio) {
      radio.addEventListener('change', function () {
        if (!radio.checked) return;
        applyExplainMode(radio.value);
        chrome.storage.sync.set({ explainMode: radio.value });
      });
    });
  }

  // ---------- 初始化 ----------
  function init() {
    bindExplainMode();
    chrome.storage.sync.get(DEFAULT_CONFIG).then(function (config) {
      applyExplainMode(config.explainMode);
    });
    return chrome.tabs.query({ active: true, currentWindow: true }).then(function (tabs) {
      var tab = tabs && tabs[0];
      activeTab = tab;
      if (!isUsablePage(tab)) {
        els.errorText1.textContent = '当前页面不支持使用（浏览器内置页或商店页）。请在普通网页上选中术语后使用。';
        showState('mode1', 'error');
        return;
      }
      return ensureContentScript(tab.id).then(function (ctx) {
        pageContext = ctx;
        renderForMode(activeMode);
      }).catch(function () {
        showError('mode1', '无法连接到页面脚本，请刷新页面后重试。');
      });
    });
  }

  // ---------- 模式一：流式获取解释 ----------
  function explain() {
    var term = (els.termInput.value || '').trim() || (pageContext && pageContext.selection) || '';
    if (!term) {
      showState('mode1', 'idle');
      return;
    }
    lastTerm = term;
    return chrome.storage.sync.get(DEFAULT_CONFIG).then(function (config) {
      if (!config.apiKey) {
        showError('mode1', '尚未配置 API Key。请前往设置页填写，或切换到「模式二」使用免费试用。');
        return;
      }
      showState('mode1', 'loading');
      els.streamArea.textContent = '正在思考…';

      var streamed = '';
      var retrying = false;
      return AI.callAIStream({
        apiKey: config.apiKey,
        baseUrl: config.baseUrl,
        model: config.model,
        mode: config.explainMode,
        term: term,
        context: pageContext.context,
        timeoutMs: (Number(config.timeoutSeconds) || 10) * 1000,
        onRetry: function (attempt) {
          retrying = true;
          els.streamArea.textContent = '网络异常，正在自动重试（第 ' + attempt + ' 次）…';
        }
      }, function (delta) {
        if (retrying) {
          retrying = false;
          els.streamArea.innerHTML = '';
        }
        streamed += delta;
        els.streamArea.innerHTML = renderMd(streamed);
        els.streamArea.scrollTop = els.streamArea.scrollHeight;
      }).then(function (result) {
        lastAnswer = result.content;
        showResult(result.content, result.usage, '');
        if (activeMode !== 'mode1') switchMode('mode1'); // 完成时回到模式一展示
        return accumulateTokens(result.usage);
      }).catch(function (err) {
        if (streamed.trim()) {
          // 流式中断但已有部分内容：降级展示并提示
          lastAnswer = streamed.trim();
          showResult(lastAnswer, null, (err && err.message) || '输出中断，以上为已生成的部分内容。');
        } else {
          showError('mode1', (err && err.message) || '出错了，请重试。');
        }
      });
    });
  }

  function showResult(answer, usage, warning) {
    lastAnswer = answer;
    var isLong = answer.length > LONG_RESULT_THRESHOLD;
    var preview = isLong ? answer.slice(0, LONG_RESULT_THRESHOLD) + '…' : answer;
    els.resultText.innerHTML = sectionizeAnswer(preview);
    clearHighlight();
    els.btnOpenPage.classList.toggle('hidden', !isLong);
    els.usageLine.textContent = formatUsage(usage);
    els.resultWarn.textContent = warning || '';
    els.resultWarn.classList.toggle('hidden', !warning);
    showState('mode1', 'result');
  }

  function formatUsage(usage) {
    if (!usage) return '本次 token：—';
    return '本次 token：' + usage.total_tokens +
      '（输入 ' + usage.prompt_tokens + ' · 输出 ' + usage.completion_tokens + '）';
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

  function openPageAnswer() {
    if (!activeTab || !lastAnswer) return;
    chrome.tabs.sendMessage(activeTab.id, {
      type: 'SHOW_ANSWER',
      text: lastAnswer,
      term: lastTerm || (pageContext && pageContext.selection) || ''
    }).catch(function () {
      showError('mode1', '无法在页面显示完整释义，请刷新页面后重试。');
    });
  }

  // ---------- 模式二：免费试用 ----------
  function startTrial() {
    if (!pageContext || !pageContext.selection) {
      showState('mode2', 'idle');
      return;
    }
    return chrome.storage.sync.get(DEFAULT_CONFIG).then(function (config) {
      var target = (config.webTarget && config.webTarget.url) || DEFAULT_CONFIG.webTarget.url;
      var prompt = AI.buildUserPrompt(pageContext.selection, pageContext.context);
      return chrome.runtime.sendMessage({ type: 'OPEN_WEB_ASSIST', url: target, prompt: prompt })
        .then(function () {
          showState('mode2', 'paste');
        })
        .catch(function (err) {
          showError('mode2', '打开 AI 网页版失败：' + ((err && err.message) || err));
        });
    });
  }

  function showPastedAnswer() {
    var text = els.pasteArea.value.trim();
    if (!text) {
      els.pasteArea.focus();
      return;
    }
    lastAnswer = text.length > MAX_PASTE_CHARS ? text.slice(0, MAX_PASTE_CHARS) + '…' : text;
    els.resultText.innerHTML = renderMd(lastAnswer);
    clearHighlight();
    els.usageLine.textContent = '';
    els.resultWarn.textContent = '';
    els.resultWarn.classList.add('hidden');
    els.btnOpenPage.classList.add('hidden');
    showState('mode1', 'result');
    switchMode('mode1');
  }

  // ---------- 复制 ----------
  function copyResult() {
    if (!lastAnswer) return;
    return navigator.clipboard.writeText(lastAnswer).catch(function () {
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

  function openOptions() {
    chrome.runtime.openOptionsPage();
  }

  function bindEvents() {
    bindDetailTags();
    els.tabMode1.addEventListener('click', function () { switchMode('mode1'); });
    els.tabMode2.addEventListener('click', function () { switchMode('mode2'); });
    els.btnExplain.addEventListener('click', explain);
    els.termInput.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') explain();
    });
    els.btnTrial.addEventListener('click', startTrial);
    els.btnRetry.addEventListener('click', init);
    els.btnRetry2.addEventListener('click', init);
    els.btnAgain.addEventListener('click', init);
    els.btnCopy.addEventListener('click', copyResult);
    els.btnOpenPage.addEventListener('click', openPageAnswer);
    els.btnGotoSettings.addEventListener('click', openOptions);
    els.btnGotoSettings2.addEventListener('click', openOptions);
    els.btnSettings.addEventListener('click', openOptions);
    els.btnPasteShow.addEventListener('click', showPastedAnswer);
    els.btnReopen.addEventListener('click', startTrial);
  }

  bindEvents();
  init();
})();
