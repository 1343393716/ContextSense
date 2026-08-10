/**
 * AI 调用封装（popup / options 共用）。
 * 原生 fetch 直连 OpenAI 兼容接口，异常按类型分类，给出友好提示。
 * 浏览器中挂载到 window.AI；Node 环境（单元测试）通过 module.exports 导出。
 */
(function (global) {
  'use strict';

  var DEFAULT_TIMEOUT_MS = 30000;   // 兜底值；popup/options 会按用户配置（默认 10s）传入 timeoutMs
  var MAX_TOKENS = 600;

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

  function systemPrompt(mode) {
    if (mode === 'professional') {
      return '你是一个专业术语解释助手。用户会提供一段文章背景和一个专业术语（可能是缩写）。' +
        '请结合文章背景，从以下四个方面解释该术语在此语境下的含义，' +
        '并严格用 Markdown 二级标题分节输出，标题固定为：' +
        '## 全称、## 含义、## 示例、## 补充。' +
        '四节内容对应：1) 全称与中文名（如为缩写）；2) 在当前语境中的具体含义（紧扣文章内容，不要照搬词典）；' +
        '3) 一个贴近文章的示例；4) 一句话补充说明或相关概念。' +
        '要求：用中文回答；每节控制在 100 字以内；直接输出，不要复述问题。';
    }
    return '你是一个通俗易懂的术语解释助手。用户会提供一段文章背景和一个专业术语（可能是缩写）。' +
      '请用日常口语向非专业读者解释该术语在此语境下的意思，不要求固定格式，怎么好懂怎么写；' +
      '可以给一个简短示例或类比，但不要罗列章节，尽量少用术语。' +
      '要求：用中文回答；整体控制在 200 字以内；直接输出，不要复述问题。';
  }

  function buildUserPrompt(term, context) {
    var title = context && context.title ? context.title : '';
    var excerpt = context && context.excerpt ? context.excerpt : '';
    return '请解释术语「' + term + '」在这个语境下的含义。' +
      '\n\n文章标题：' + title +
      '\n\n文章背景：\n' + excerpt;
  }

  function buildMessages(term, context, mode) {
    return [
      { role: 'system', content: systemPrompt(mode) },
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

  function normalizeUsage(u) {
    if (!u) return null;
    var prompt = Number(u.prompt_tokens) || 0;
    var completion = Number(u.completion_tokens) || 0;
    var total = Number(u.total_tokens) || (prompt + completion);
    return { prompt_tokens: prompt, completion_tokens: completion, total_tokens: total };
  }

  function accumulateUsage(current, usage) {
    var c = current || { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 };
    var u = usage || {};
    return {
      prompt_tokens: (Number(c.prompt_tokens) || 0) + (Number(u.prompt_tokens) || 0),
      completion_tokens: (Number(c.completion_tokens) || 0) + (Number(u.completion_tokens) || 0),
      total_tokens: (Number(c.total_tokens) || 0) + (Number(u.total_tokens) || 0)
    };
  }

  function handleSSELine(line, state) {
    var trimmed = String(line || '').trim();
    if (trimmed.indexOf('data:') !== 0) return;
    var payload = trimmed.slice(5).trim();
    if (!payload || payload === '[DONE]') return;
    var obj;
    try {
      obj = JSON.parse(payload);
    } catch (e) {
      return; // 忽略非 JSON 的行（如 keep-alive 注释）
    }
    if (obj.usage && (obj.usage.prompt_tokens !== undefined || obj.usage.total_tokens !== undefined)) {
      state.usage = normalizeUsage(obj.usage);
    }
    var delta = obj.choices && obj.choices[0] && obj.choices[0].delta && obj.choices[0].delta.content;
    if (typeof delta === 'string' && delta) {
      state.content += delta;
      if (state.onChunk) state.onChunk(delta);
    }
  }

  /**
   * 模式一流式调用（SSE 逐字渲染）。
   * @param {Object} opts 同 callAI，另支持 maxRetries（默认 1）
   * @param {Function} onChunk 每收到一段内容增量时回调（渲染用）
   * @returns {Promise<{content: string, usage: Object|null}>}
   */
  async function callAIStream(opts, onChunk) {
    var apiKey = String(opts.apiKey || '').trim();
    var baseUrl = normalizeBaseUrl(opts.baseUrl);
    var model = String(opts.model || 'deepseek-chat').trim();
    var timeoutMs = opts.timeoutMs || DEFAULT_TIMEOUT_MS;
    var fetchImpl = opts.fetchImpl || global.fetch;
    var maxRetries = opts.maxRetries === undefined ? 3 : opts.maxRetries;
    var mode = opts.mode === 'professional' ? 'professional' : 'casual';

    if (!apiKey) throw ApiError('unauthorized', ERROR_MESSAGES.unauthorized);
    if (!baseUrl) throw ApiError('config', ERROR_MESSAGES.config);

    var url = baseUrl + '/v1/chat/completions';
    var controller = new AbortController();
    var timer = null;
    var attempts = 0;

    function requestOptions() {
      return {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': 'Bearer ' + apiKey
        },
        body: JSON.stringify({
          model: model,
          messages: buildMessages(opts.term, opts.context, mode),
          max_tokens: MAX_TOKENS,
          stream: true,
          stream_options: { include_usage: true }
        }),
        signal: controller.signal
      };
    }

    function resetInactivityTimer() {
      if (timer) clearTimeout(timer);
      timer = setTimeout(function () {
        controller.abort();
      }, timeoutMs);
    }

    async function doFetch() {
      try {
        return await fetchImpl(url, requestOptions());
      } catch (err) {
        if (err && (err.name === 'AbortError' || err.code === 20)) {
          throw ApiError('timeout', ERROR_MESSAGES.timeout + '（' + Math.round(timeoutMs / 1000) + ' 秒）');
        }
        // 网络级失败：自动重试 1 次（尚未收到任何响应，重复成本可控）
        if (attempts < maxRetries) {
          attempts += 1;
          if (opts.onRetry) opts.onRetry(attempts);
          return doFetch();
        }
        throw ApiError('network', ERROR_MESSAGES.network + '（已自动重试 ' + attempts + ' 次）');
      }
    }

    var resp = await doFetch();

    if (!resp.ok) {
      var detail = await readErrorDetail(resp);
      if (resp.status === 401) throw ApiError('unauthorized', ERROR_MESSAGES.unauthorized);
      if (resp.status === 403) throw ApiError('forbidden', ERROR_MESSAGES.forbidden);
      if (resp.status === 429) throw ApiError('rate_limit', ERROR_MESSAGES.rate_limit);
      if (resp.status >= 500) throw ApiError('server', ERROR_MESSAGES.server + '（HTTP ' + resp.status + '）');
      throw ApiError('http', ERROR_MESSAGES.http + '（HTTP ' + resp.status + '）' + (detail ? '：' + detail : ''));
    }

    var reader = resp.body && resp.body.getReader ? resp.body.getReader() : null;

    // 网关未返回流式 body：降级为整体 JSON（不流式渲染）
    if (!reader) {
      var data = await resp.json();
      var wholeContent = data && data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content;
      if (typeof wholeContent !== 'string' || !wholeContent.trim()) {
        throw ApiError('parse', ERROR_MESSAGES.parse);
      }
      var wholeUsage = normalizeUsage(data && data.usage);
      if (onChunk) onChunk(wholeContent);
      return { content: wholeContent.trim(), usage: wholeUsage };
    }

    var decoder = new TextDecoder('utf-8');
    var buffer = '';
    var state = { content: '', usage: null, onChunk: onChunk };

    try {
      resetInactivityTimer();
      while (true) {
        var piece;
        try {
          piece = await reader.read();
        } catch (err) {
          if (err && err.name === 'AbortError') {
            throw ApiError('timeout', ERROR_MESSAGES.timeout + '（' + Math.round(timeoutMs / 1000) + ' 秒）');
          }
          throw ApiError('network', ERROR_MESSAGES.network);
        }
        if (piece.done) break;
        resetInactivityTimer();
        buffer += decoder.decode(piece.value, { stream: true });
        var lines = buffer.split('\n');
        buffer = lines.pop();
        for (var i = 0; i < lines.length; i++) handleSSELine(lines[i], state);
      }
      if (buffer.trim()) handleSSELine(buffer, state);
    } finally {
      if (timer) clearTimeout(timer);
    }

    if (!state.content.trim()) {
      throw ApiError('parse', ERROR_MESSAGES.parse);
    }
    return { content: state.content.trim(), usage: state.usage };
  }

  var api = {
    callAI: callAI,
    callAIStream: callAIStream,
    ApiError: ApiError,
    ERROR_MESSAGES: ERROR_MESSAGES,
    systemPrompt: systemPrompt,
    buildUserPrompt: buildUserPrompt,
    buildMessages: buildMessages,
    normalizeUsage: normalizeUsage,
    accumulateUsage: accumulateUsage,
    handleSSELine: handleSSELine
  };

  global.AI = api;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : window);
