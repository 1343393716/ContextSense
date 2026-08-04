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
