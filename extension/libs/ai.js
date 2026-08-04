/**
 * AI 调用封装（popup / options 共用）。
 * 原生 fetch 直连 OpenAI 兼容接口，异常按类型分类，给出友好提示。
 * 浏览器中挂载到 window.AI；Node 环境（单元测试）通过 module.exports 导出。
 */
(function (global) {
  'use strict';

  var DEFAULT_TIMEOUT_MS = 30000;
  var MAX_TOKENS = 300;

  function ApiError(code, message) {
    var err = new Error(message);
    err.name = 'ApiError';
    err.code = code;
    return err;
  }

  var ERROR_MESSAGES = {
    config: '配置不完整，请前往设置页检查。',
    timeout: '请求超时，请检查网络后重试。',
    network: '网络连接失败，请检查网络或代理设置后重试。',
    unauthorized: 'API Key 无效或已过期，请前往设置页检查。',
    forbidden: '没有访问权限（403），请检查 Base URL 与模型配置。',
    rate_limit: '请求过于频繁（429），请稍后再试。',
    server: 'AI 服务端暂时不可用，请稍后再试。',
    parse: 'AI 返回内容为空或格式异常，请重试。',
    http: '请求失败，请稍后重试。'
  };

  function normalizeBaseUrl(baseUrl) {
    return String(baseUrl || '').trim().replace(/\/+$/, '');
  }

  function systemPrompt() {
    return '你是一个专业术语解释助手。用户会提供一段文章背景和一个专业术语（可能是缩写）。' +
      '请结合文章背景，解释该术语在此特定语境下的准确含义，不要照搬通用词典释义。要求：' +
      '1) 用中文回答；2) 正文控制在 150 字以内；3) 若为缩写，先给出全称再解释；' +
      '4) 直接输出释义，不要复述问题或添加额外说明。';
  }

  function buildUserPrompt(term, context) {
    var title = context && context.title ? context.title : '';
    var excerpt = context && context.excerpt ? context.excerpt : '';
    return '请解释术语「' + term + '」在这个语境下的含义。' +
      '\n\n文章标题：' + title +
      '\n\n文章背景：\n' + excerpt;
  }

  function buildMessages(term, context) {
    return [
      { role: 'system', content: systemPrompt() },
      { role: 'user', content: buildUserPrompt(term, context) }
    ];
  }

  async function readErrorDetail(resp) {
    try {
      var text = await resp.text();
      try {
        var json = JSON.parse(text);
        if (json && json.error && json.error.message) return String(json.error.message);
        if (json && json.message) return String(json.message);
      } catch (e) { /* 非 JSON 响应体 */ }
      return text ? text.slice(0, 200) : '';
    } catch (e) {
      return '';
    }
  }

  /**
   * @param {Object} opts
   * @param {string} opts.apiKey
   * @param {string} opts.baseUrl  如 https://api.deepseek.com（可自定义任意地址）
   * @param {string} opts.model
   * @param {string} opts.term     待解释术语
   * @param {Object} opts.context  { title, excerpt }
   * @param {number} [opts.timeoutMs]
   * @param {Function} [opts.fetchImpl] 测试注入用，默认 global.fetch
   * @returns {Promise<string>} 释义文本
   */
  async function callAI(opts) {
    var apiKey = String(opts.apiKey || '').trim();
    var baseUrl = normalizeBaseUrl(opts.baseUrl);
    var model = String(opts.model || 'deepseek-chat').trim();
    var timeoutMs = opts.timeoutMs || DEFAULT_TIMEOUT_MS;
    var fetchImpl = opts.fetchImpl || global.fetch;

    if (!apiKey) throw ApiError('unauthorized', ERROR_MESSAGES.unauthorized);
    if (!baseUrl) throw ApiError('config', ERROR_MESSAGES.config);

    var controller = new AbortController();
    var timer = setTimeout(function () { controller.abort(); }, timeoutMs);
    var url = baseUrl + '/v1/chat/completions';

    try {
      var resp;
      try {
        resp = await fetchImpl(url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': 'Bearer ' + apiKey
          },
          body: JSON.stringify({
            model: model,
            messages: buildMessages(opts.term, opts.context),
            max_tokens: MAX_TOKENS,
            stream: false
          }),
          signal: controller.signal
        });
      } catch (err) {
        if (err && (err.name === 'AbortError' || err.code === 20)) {
          throw ApiError('timeout', ERROR_MESSAGES.timeout + '（' + Math.round(timeoutMs / 1000) + ' 秒）');
        }
        throw ApiError('network', ERROR_MESSAGES.network);
      }

      if (!resp.ok) {
        var detail = await readErrorDetail(resp);
        if (resp.status === 401) throw ApiError('unauthorized', ERROR_MESSAGES.unauthorized);
        if (resp.status === 403) throw ApiError('forbidden', ERROR_MESSAGES.forbidden);
        if (resp.status === 429) throw ApiError('rate_limit', ERROR_MESSAGES.rate_limit);
        if (resp.status >= 500) throw ApiError('server', ERROR_MESSAGES.server + '（HTTP ' + resp.status + '）');
        throw ApiError('http', ERROR_MESSAGES.http + '（HTTP ' + resp.status + '）' + (detail ? '：' + detail : ''));
      }

      var data;
      try {
        data = await resp.json();
      } catch (e) {
        throw ApiError('parse', ERROR_MESSAGES.parse + '（响应不是有效的 JSON）');
      }
      var content = data && data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content;
      if (typeof content !== 'string' || !content.trim()) {
        throw ApiError('parse', ERROR_MESSAGES.parse);
      }
      return content.trim();
    } finally {
      clearTimeout(timer);
    }
  }

  var api = {
    callAI: callAI,
    ApiError: ApiError,
    ERROR_MESSAGES: ERROR_MESSAGES,
    systemPrompt: systemPrompt,
    buildUserPrompt: buildUserPrompt,
    buildMessages: buildMessages
  };

  global.AI = api;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : window);
