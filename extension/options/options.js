/**
 * 设置页：API Key / Base URL / 模型 / 模式二 AI 网页版选择。
 * 全部存入 chrome.storage.sync；「清除配置」后切换回免费试用模式。
 */
(() => {
  'use strict';

  var DEFAULTS = {
    apiKey: '',
    baseUrl: 'https://api.deepseek.com',
    model: 'deepseek-chat',
    webTarget: { name: 'deepseek', url: 'https://chat.deepseek.com/' }
  };

  var WEB_TARGETS = {
    deepseek: { name: 'deepseek', url: 'https://chat.deepseek.com/' },
    qwen: { name: 'qwen', url: 'https://chat.qwen.ai/' },
    doubao: { name: 'doubao', url: 'https://www.doubao.com/chat/' },
    kimi: { name: 'kimi', url: 'https://kimi.moonshot.cn/' },
    custom: { name: 'custom', url: '' }
  };

  var $ = function (id) { return document.getElementById(id); };

  var els = {
    apiKey: $('apiKey'),
    baseUrl: $('baseUrl'),
    model: $('model'),
    webTarget: $('webTarget'),
    webTargetUrl: $('webTargetUrl'),
    rowCustomUrl: $('row-custom-url'),
    btnToggleKey: $('btn-toggle-key'),
    btnSave: $('btn-save'),
    btnTest: $('btn-test'),
    btnClear: $('btn-clear'),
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

  function load() {
    return chrome.storage.sync.get(DEFAULTS).then(function (cfg) {
      els.apiKey.value = cfg.apiKey || '';
      els.baseUrl.value = cfg.baseUrl || DEFAULTS.baseUrl;
      els.model.value = cfg.model || DEFAULTS.model;
      var name = (cfg.webTarget && cfg.webTarget.name) || 'deepseek';
      els.webTarget.value = WEB_TARGETS[name] ? name : 'custom';
      els.webTargetUrl.value = (cfg.webTarget && cfg.webTarget.url) || '';
      syncCustomRow();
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
      webTarget: webTarget
    }).then(function () {
      setStatus('已保存 ✓');
    });
  }

  function clearConfig() {
    return chrome.storage.sync.remove(['apiKey', 'baseUrl', 'model', 'webTarget']).then(function () {
      els.apiKey.value = '';
      els.baseUrl.value = DEFAULTS.baseUrl;
      els.model.value = DEFAULTS.model;
      els.webTarget.value = 'deepseek';
      els.webTargetUrl.value = '';
      syncCustomRow();
      setStatus('配置已清除，已切换为「免费试用」模式。');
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
      timeoutMs: 15000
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
