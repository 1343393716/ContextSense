/**
 * 设置页（v0.2）：
 *   - 模式一：API Key / Base URL / 模型 / 超时时间（默认 10s）/ 测试连接 / 清除
 *   - 累计 Token 统计：chrome.storage.local 持久化，支持重置
 *   - 模式二：AI 网页版选择（DeepSeek / Qwen / 豆包 / Kimi / 自定义）
 */
(() => {
  'use strict';

  var DEFAULTS = {
    apiKey: '',
    baseUrl: 'https://api.deepseek.com',
    model: 'deepseek-chat',
    timeoutSeconds: 10,
    explainMode: 'casual',
    webTarget: { name: 'deepseek', url: 'https://chat.deepseek.com/' }
  };

  var WEB_TARGETS = {
    deepseek: { name: 'deepseek', url: 'https://chat.deepseek.com/' },
    qwen: { name: 'qwen', url: 'https://chat.qwen.ai/' },
    doubao: { name: 'doubao', url: 'https://www.doubao.com/chat/' },
    kimi: { name: 'kimi', url: 'https://kimi.moonshot.cn/' },
    custom: { name: 'custom', url: '' }
  };

  var EMPTY_STATS = { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 };

  var $ = function (id) { return document.getElementById(id); };

  var els = {
    apiKey: $('apiKey'),
    baseUrl: $('baseUrl'),
    model: $('model'),
    timeoutSeconds: $('timeoutSeconds'),
    explainMode: $('explainMode'),
    webTarget: $('webTarget'),
    webTargetUrl: $('webTargetUrl'),
    rowCustomUrl: $('row-custom-url'),
    btnToggleKey: $('btn-toggle-key'),
    btnSave: $('btn-save'),
    btnTest: $('btn-test'),
    btnClear: $('btn-clear'),
    btnResetTokens: $('btn-reset-tokens'),
    statPrompt: $('statPrompt'),
    statCompletion: $('statCompletion'),
    statTotal: $('statTotal'),
    status: $('status')
  };

  function setStatus(text, isError) {
    els.status.textContent = text;
    els.status.classList.toggle('error', !!isError);
  }

  function syncCustomRow() {
    var isCustom = els.webTarget.value === 'custom';
    els.rowCustomUrl.classList.toggle('hidden', !isCustom);
  }

  function clampTimeout(value) {
    var n = Math.round(Number(value));
    if (!Number.isFinite(n) || n < 5) return 5;
    if (n > 120) return 120;
    return n;
  }

  function load() {
    return chrome.storage.sync.get(DEFAULTS).then(function (cfg) {
      els.apiKey.value = cfg.apiKey || '';
      els.baseUrl.value = cfg.baseUrl || DEFAULTS.baseUrl;
      els.model.value = cfg.model || DEFAULTS.model;
      els.timeoutSeconds.value = clampTimeout(cfg.timeoutSeconds);
      els.explainMode.value = cfg.explainMode === 'professional' ? 'professional' : 'casual';
      var name = (cfg.webTarget && cfg.webTarget.name) || 'deepseek';
      els.webTarget.value = WEB_TARGETS[name] ? name : 'custom';
      els.webTargetUrl.value = (cfg.webTarget && cfg.webTarget.url) || '';
      syncCustomRow();
      return loadTokenStats();
    });
  }

  function loadTokenStats() {
    return chrome.storage.local.get({ tokenStats: EMPTY_STATS }).then(function (data) {
      var s = data.tokenStats || EMPTY_STATS;
      els.statPrompt.textContent = Number(s.prompt_tokens) || 0;
      els.statCompletion.textContent = Number(s.completion_tokens) || 0;
      els.statTotal.textContent = Number(s.total_tokens) || 0;
    });
  }

  function collectWebTarget() {
    var name = els.webTarget.value;
    if (name === 'custom') {
      var customUrl = els.webTargetUrl.value.trim();
      if (!/^https:\/\//i.test(customUrl)) {
        throw new Error('自定义网址必须是 https:// 开头的地址');
      }
      return { name: name, url: customUrl };
    }
    return WEB_TARGETS[name];
  }

  function save() {
    var webTarget;
    try {
      webTarget = collectWebTarget();
    } catch (err) {
      setStatus(err.message, true);
      return;
    }
    return chrome.storage.sync.set({
      apiKey: els.apiKey.value.trim(),
      baseUrl: els.baseUrl.value.trim() || DEFAULTS.baseUrl,
      model: els.model.value.trim() || DEFAULTS.model,
      timeoutSeconds: clampTimeout(els.timeoutSeconds.value),
      explainMode: els.explainMode.value === 'professional' ? 'professional' : 'casual',
      webTarget: webTarget
    }).then(function () {
      setStatus('已保存 ✓');
    });
  }

  function clearConfig() {
    return chrome.storage.sync.remove(['apiKey', 'baseUrl', 'model', 'timeoutSeconds', 'explainMode', 'webTarget']).then(function () {
      els.apiKey.value = '';
      els.baseUrl.value = DEFAULTS.baseUrl;
      els.model.value = DEFAULTS.model;
      els.timeoutSeconds.value = DEFAULTS.timeoutSeconds;
      els.explainMode.value = DEFAULTS.explainMode;
      els.webTarget.value = 'deepseek';
      els.webTargetUrl.value = '';
      syncCustomRow();
      setStatus('配置已清除，已切换为「免费试用」模式。');
    });
  }

  function resetTokenStats() {
    return chrome.storage.local.set({ tokenStats: EMPTY_STATS }).then(function () {
      return loadTokenStats();
    }).then(function () {
      setStatus('累计统计已重置。');
    });
  }

  function testConnection() {
    var cfg = {
      apiKey: els.apiKey.value.trim(),
      baseUrl: els.baseUrl.value.trim() || DEFAULTS.baseUrl,
      model: els.model.value.trim() || DEFAULTS.model
    };
    if (!cfg.apiKey) {
      setStatus('请先填写 API Key', true);
      return;
    }
    setStatus('正在测试连接…');
    return AI.callAI({
      apiKey: cfg.apiKey,
      baseUrl: cfg.baseUrl,
      model: cfg.model,
      term: '测试',
      context: { title: '连接测试', excerpt: '这是一个连接测试。' },
      timeoutMs: clampTimeout(els.timeoutSeconds.value) * 1000
    }).then(function () {
      setStatus('连接成功 ✓');
    }).catch(function (err) {
      setStatus('连接失败：' + ((err && err.message) || err), true);
    });
  }

  function bindEvents() {
    els.btnSave.addEventListener('click', save);
    els.btnClear.addEventListener('click', clearConfig);
    els.btnTest.addEventListener('click', testConnection);
    els.btnResetTokens.addEventListener('click', resetTokenStats);
    els.webTarget.addEventListener('change', syncCustomRow);
    els.btnToggleKey.addEventListener('click', function () {
      var show = els.apiKey.type === 'password';
      els.apiKey.type = show ? 'text' : 'password';
      els.btnToggleKey.textContent = show ? '隐藏' : '显示';
    });
  }

  bindEvents();
  load();
})();
