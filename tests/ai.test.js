'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const AI = require('../extension/libs/ai.js');

function jsonResponse(body, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
    text: async () => (typeof body === 'string' ? body : JSON.stringify(body))
  };
}

const BASE = { apiKey: 'sk-test', baseUrl: 'https://api.deepseek.com/', model: 'deepseek-chat', term: 'MCP', context: { title: '标题', excerpt: '正文' } };

test('成功：返回 content 并去除首尾空白', async () => {
  const fetchImpl = async () => jsonResponse({ choices: [{ message: { content: '  MCP 全称 Model Context Protocol。  ' } }] });
  const result = await AI.callAI(Object.assign({}, BASE, { fetchImpl }));
  assert.equal(result, 'MCP 全称 Model Context Protocol。');
});

test('成功：请求 URL 拼接正确（去掉尾部斜杠）且携带 Bearer 头', async () => {
  let captured = null;
  const fetchImpl = async (url, opts) => {
    captured = { url, opts };
    return jsonResponse({ choices: [{ message: { content: 'ok' } }] });
  };
  await AI.callAI(Object.assign({}, BASE, { fetchImpl }));
  assert.equal(captured.url, 'https://api.deepseek.com/v1/chat/completions');
  assert.equal(captured.opts.headers.Authorization, 'Bearer sk-test');
  assert.equal(JSON.parse(captured.opts.body).model, 'deepseek-chat');
});

test('401 -> unauthorized', async () => {
  const fetchImpl = async () => jsonResponse({ error: { message: 'Invalid API key' } }, 401);
  await assert.rejects(
    () => AI.callAI(Object.assign({}, BASE, { fetchImpl })),
    (err) => err.code === 'unauthorized' && err.message.includes('API Key')
  );
});

test('403 -> forbidden', async () => {
  const fetchImpl = async () => jsonResponse({}, 403);
  await assert.rejects(
    () => AI.callAI(Object.assign({}, BASE, { fetchImpl })),
    (err) => err.code === 'forbidden'
  );
});

test('429 -> rate_limit', async () => {
  const fetchImpl = async () => jsonResponse({}, 429);
  await assert.rejects(
    () => AI.callAI(Object.assign({}, BASE, { fetchImpl })),
    (err) => err.code === 'rate_limit' && err.message.includes('429')
  );
});

test('5xx -> server', async () => {
  const fetchImpl = async () => jsonResponse({}, 503);
  await assert.rejects(
    () => AI.callAI(Object.assign({}, BASE, { fetchImpl })),
    (err) => err.code === 'server' && err.message.includes('503')
  );
});

test('4xx 其他 -> http 且附带响应体详情', async () => {
  const fetchImpl = async () => jsonResponse({ error: { message: 'bad context length' } }, 400);
  await assert.rejects(
    () => AI.callAI(Object.assign({}, BASE, { fetchImpl })),
    (err) => err.code === 'http' && err.message.includes('400') && err.message.includes('bad context length')
  );
});

test('fetch 抛 AbortError -> timeout', async () => {
  const fetchImpl = async () => {
    const e = new Error('aborted');
    e.name = 'AbortError';
    throw e;
  };
  await assert.rejects(
    () => AI.callAI(Object.assign({}, BASE, { fetchImpl })),
    (err) => err.code === 'timeout' && err.message.includes('超时')
  );
});

test('fetch 抛 TypeError -> network', async () => {
  const fetchImpl = async () => { throw new TypeError('fetch failed'); };
  await assert.rejects(
    () => AI.callAI(Object.assign({}, BASE, { fetchImpl })),
    (err) => err.code === 'network' && err.message.includes('网络')
  );
});

test('响应成功但无 choices -> parse', async () => {
  const fetchImpl = async () => jsonResponse({ choices: [] });
  await assert.rejects(
    () => AI.callAI(Object.assign({}, BASE, { fetchImpl })),
    (err) => err.code === 'parse'
  );
});

test('未配置 API Key -> unauthorized（友好提示）', async () => {
  await assert.rejects(
    () => AI.callAI(Object.assign({}, BASE, { apiKey: '  ', fetchImpl: async () => jsonResponse({}) })),
    (err) => err.code === 'unauthorized'
  );
});

test('未配置 Base URL -> config', async () => {
  await assert.rejects(
    () => AI.callAI(Object.assign({}, BASE, { baseUrl: '  ', fetchImpl: async () => jsonResponse({}) })),
    (err) => err.code === 'config'
  );
});

test('buildMessages：包含 system 角色与术语/上下文', () => {
  const messages = AI.buildMessages('LLM', { title: 'AI 基础', excerpt: 'LLM 是近年热点。' });
  assert.equal(messages[0].role, 'system');
  assert.equal(messages[1].role, 'user');
  assert.ok(messages[1].content.includes('LLM'));
  assert.ok(messages[1].content.includes('AI 基础'));
  assert.ok(messages[1].content.includes('LLM 是近年热点。'));
});

test('systemPrompt：专业模式为四段式详解', () => {
  const p = AI.systemPrompt('professional');
  assert.ok(p.includes('四个方面'));
  assert.ok(p.includes('## 全称'));
  assert.ok(p.includes('100 字'));
  assert.ok(p.includes('全称与中文名'));
});

test('systemPrompt：默认/非专业模式通俗简短', () => {
  const p = AI.systemPrompt('casual');
  assert.ok(p.includes('200 字'));
  assert.ok(p.includes('通俗'));
  assert.ok(!p.includes('四个方面'));
  assert.equal(AI.systemPrompt(), AI.systemPrompt('casual'));
});

test('buildMessages：按模式选择系统提示词', () => {
  const casual = AI.buildMessages('MCP', { title: 't', excerpt: 'e' }, 'casual');
  const professional = AI.buildMessages('MCP', { title: 't', excerpt: 'e' }, 'professional');
  assert.equal(casual[0].content, AI.systemPrompt('casual'));
  assert.equal(professional[0].content, AI.systemPrompt('professional'));
});

test('callAIStream：请求体携带所选模式的系统提示词', async () => {
  let captured = null;
  const fetchImpl = async (url, opts) => {
    captured = JSON.parse(opts.body);
    return streamResponse([sse({ choices: [{ delta: { content: 'ok' } }] }), 'data: [DONE]\n\n']);
  };
  await AI.callAIStream(Object.assign({}, BASE, { mode: 'professional', fetchImpl }), () => {});
  assert.equal(captured.messages[0].content, AI.systemPrompt('professional'));
});

test('buildUserPrompt：无上下文时也能生成', () => {
  const prompt = AI.buildUserPrompt('MCP', null);
  assert.ok(prompt.includes('MCP'));
});

test('响应 200 但非 JSON -> parse 友好提示', async () => {
  const fetchImpl = async () => ({ ok: true, status: 200, json: async () => { throw new SyntaxError('Unexpected token <'); }, text: async () => '<html>gateway</html>' });
  await assert.rejects(
    () => AI.callAI(Object.assign({}, BASE, { fetchImpl })),
    (err) => err.code === 'parse' && err.message.includes('JSON')
  );
});

// ================= v0.2：流式调用与 token 统计 =================

function sse(obj) {
  return 'data: ' + JSON.stringify(obj) + '\n\n';
}

function sseStream(chunks, signal) {
  return new ReadableStream({
    start(controller) {
      if (signal) {
        signal.addEventListener('abort', function () {
          controller.error(new DOMException('The operation was aborted.', 'AbortError'));
        });
      }
      for (const c of chunks) controller.enqueue(new TextEncoder().encode(c));
      controller.close();
    }
  });
}

function streamResponse(chunks, status = 200, signal) {
  return {
    ok: status >= 200 && status < 300,
    status,
    body: sseStream(chunks, signal),
    text: async () => JSON.stringify({ error: { message: 'err' } }),
    json: async () => ({})
  };
}

test('callAIStream：逐段累积内容并回调 onChunk，[DONE] 结束', async () => {
  const chunks = [
    sse({ choices: [{ delta: { content: 'MCP ' } }] }),
    sse({ choices: [{ delta: { content: '全称是 ' } }] }),
    sse({ choices: [{ delta: { content: 'Model Context Protocol' } }] }),
    'data: [DONE]\n\n'
  ];
  const deltas = [];
  const result = await AI.callAIStream(
    Object.assign({}, BASE, { fetchImpl: async () => streamResponse(chunks) }),
    (d) => deltas.push(d)
  );
  assert.equal(result.content, 'MCP 全称是 Model Context Protocol');
  assert.deepEqual(deltas, ['MCP ', '全称是 ', 'Model Context Protocol']);
});

test('callAIStream：从末尾 usage 块提取 token 用量', async () => {
  const chunks = [
    sse({ choices: [{ delta: { content: 'ok' } }] }),
    sse({ choices: [], usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 } }),
    'data: [DONE]\n\n'
  ];
  const result = await AI.callAIStream(Object.assign({}, BASE, { fetchImpl: async () => streamResponse(chunks) }));
  assert.deepEqual(result.usage, { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 });
});

test('callAIStream：HTTP 401 -> unauthorized（不进入流解析）', async () => {
  await assert.rejects(
    () => AI.callAIStream(Object.assign({}, BASE, { fetchImpl: async () => streamResponse([], 401) })),
    (err) => err.code === 'unauthorized'
  );
});

test('callAIStream：网络失败自动重试 3 次后成功', async () => {
  let calls = 0;
  const fetchImpl = async () => {
    calls += 1;
    if (calls <= 3) throw new TypeError('ECONNREFUSED');
    return streamResponse([sse({ choices: [{ delta: { content: '重试成功' } }] }), 'data: [DONE]\n\n']);
  };
  const result = await AI.callAIStream(Object.assign({}, BASE, { fetchImpl }));
  assert.equal(result.content, '重试成功');
  assert.equal(calls, 4);
});

test('callAIStream：重试 3 次后仍网络失败 -> network', async () => {
  let calls = 0;
  const fetchImpl = async () => {
    calls += 1;
    throw new TypeError('ECONNREFUSED');
  };
  await assert.rejects(
    () => AI.callAIStream(Object.assign({}, BASE, { fetchImpl })),
    (err) => err.code === 'network' && calls === 4
  );
});

test('callAIStream：流中无数据超时 -> timeout', async () => {
  // 永不结束的流：只有 abort 才会触发错误
  const stalledStream = (signal) => new ReadableStream({
    start(controller) {
      signal.addEventListener('abort', function () {
        controller.error(new DOMException('aborted', 'AbortError'));
      });
    }
  });
  const fetchImpl = async (url, opts) => ({
    ok: true,
    status: 200,
    body: stalledStream(opts.signal),
    text: async () => '',
    json: async () => ({})
  });
  await assert.rejects(
    () => AI.callAIStream(Object.assign({}, BASE, { fetchImpl, timeoutMs: 60 })),
    (err) => err.code === 'timeout' && err.message.includes('超时')
  );
});

test('callAIStream：网关无流式 body 时降级整体 JSON', async () => {
  const fetchImpl = async () => ({
    ok: true,
    status: 200,
    body: null,
    json: async () => ({ choices: [{ message: { content: '整体返回' } }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } }),
    text: async () => ''
  });
  const deltas = [];
  const result = await AI.callAIStream(Object.assign({}, BASE, { fetchImpl }), (d) => deltas.push(d));
  assert.equal(result.content, '整体返回');
  assert.equal(result.usage.total_tokens, 2);
  assert.deepEqual(deltas, ['整体返回']);
});

test('normalizeUsage：补全 total_tokens，空值返回 null', () => {
  assert.deepEqual(AI.normalizeUsage({ prompt_tokens: 3, completion_tokens: 7 }), { prompt_tokens: 3, completion_tokens: 7, total_tokens: 10 });
  assert.equal(AI.normalizeUsage(null), null);
});

test('accumulateUsage：累计相加且容错空值', () => {
  const cur = { prompt_tokens: 10, completion_tokens: 2, total_tokens: 12 };
  const next = AI.accumulateUsage(cur, { prompt_tokens: 5, completion_tokens: 3, total_tokens: 8 });
  assert.deepEqual(next, { prompt_tokens: 15, completion_tokens: 5, total_tokens: 20 });
  assert.deepEqual(AI.accumulateUsage(null, null), { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 });
});

test('handleSSELine：忽略非 JSON 与 [DONE] 行', () => {
  const state = { content: '', usage: null, onChunk: null };
  AI.handleSSELine('data: ping', state);
  AI.handleSSELine('data: [DONE]', state);
  AI.handleSSELine('not a data line', state);
  assert.equal(state.content, '');
  assert.equal(state.usage, null);
});

test('callAIStream：网络失败触发 onRetry 回调后成功', async () => {
  let calls = 0;
  let retried = 0;
  const fetchImpl = async () => {
    calls += 1;
    if (calls <= 3) throw new TypeError('ECONNRESET');
    return streamResponse([sse({ choices: [{ delta: { content: 'ok' } }] }), 'data: [DONE]\n\n']);
  };
  const result = await AI.callAIStream(Object.assign({}, BASE, {
    fetchImpl,
    onRetry: function (attempt) { retried = attempt; }
  }));
  assert.equal(result.content, 'ok');
  assert.equal(retried, 3);
});

test('callAIStream：重试仍失败时错误文案包含已重试次数', async () => {
  const fetchImpl = async () => { throw new TypeError('ECONNRESET'); };
  await assert.rejects(
    () => AI.callAIStream(Object.assign({}, BASE, { fetchImpl })),
    (err) => err.code === 'network' && err.message.includes('已自动重试 3 次')
  );
});
