/**
 * E2E 验证（真实 Chromium + 已解压扩展，容器内 xvfb 运行）：
 *   1) content-script 消息通道：页面选词 -> GET_CONTEXT 返回选词 + 文章上下文
 *   2) popup 页面可渲染、无 JS 异常
 *   3) 模式二填充：textarea 填充 + input 事件 + 按钮高亮 + 提示浮层，且不自动点击
 *   4) 模式二 SPA 场景：输入框延迟出现时轮询等待后填充，仍不自动点击
 */
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');

// 双模式加载：容器内用完整 playwright；宿主机回退 playwright-core（临时目录安装，不进仓库）
let playwright;
try {
  playwright = require('playwright');
} catch (e) {
  playwright = require(process.env.PLAYWRIGHT_CORE_PATH || '/tmp/contextsense-e2e/node_modules/playwright-core');
}
const chromium = playwright.chromium;

// 宿主机模式：默认用 macOS 的 Google Chrome（Chromium 内核，可加载扩展）
const DEFAULT_CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const executablePath = process.env.CHROMIUM_PATH ||
  (process.platform === 'darwin' ? DEFAULT_CHROME : undefined);

const EXT_PATH = path.join(__dirname, '..', '..', 'extension');
const FIXTURES = path.join(__dirname, 'fixtures');
const PORT = 8123;
const HOST = '127.0.0.1';

let passed = 0;
let failed = 0;
function check(name, cond, detail) {
  if (cond) {
    passed += 1;
    console.log('  ✅ ' + name);
  } else {
    failed += 1;
    console.error('  ❌ ' + name + (detail ? ' — ' + detail : ''));
  }
}

// 最小静态文件服务
const server = http.createServer((req, res) => {
  const file = path.join(FIXTURES, path.basename(req.url.split('?')[0]));
  if (!fs.existsSync(file)) {
    res.writeHead(404);
    res.end('not found');
    return;
  }
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(fs.readFileSync(file));
});

function extIdFromUrl(url) {
  const m = /^chrome-extension:\/\/([^/]+)\//.exec(url || '');
  return m ? m[1] : null;
}

// 在 SW 上下文中按路径关键词找标签页（避免 match pattern 端口限制）
function findTabByPath(pathPart) {
  return chrome.tabs.query({}).then(function (tabs) {
    return tabs.find(function (t) { return t.url && t.url.indexOf(pathPart) >= 0; });
  });
}

(async () => {
  await new Promise((resolve) => server.listen(PORT, HOST, resolve));
  console.log('== 启动真实浏览器（加载已解压扩展） ==');
  console.log('  浏览器: ' + (executablePath || 'playwright 自带 Chromium'));

  const browser = await chromium.launch({
    headless: false,
    executablePath: executablePath,
    args: [
      '--no-sandbox',
      '--disable-dev-shm-usage',
      '--disable-extensions-except=' + EXT_PATH,
      '--load-extension=' + EXT_PATH
    ]
  });

  try {
    const context = await browser.newContext();

    // 等待扩展 Service Worker 注册
    let sw = null;
    for (let i = 0; i < 60 && !sw; i += 1) {
      sw = context.serviceWorkers()[0] || null;
      if (!sw) await new Promise((r) => setTimeout(r, 300));
    }
    check('扩展 Service Worker 已注册', !!sw);
    if (!sw) throw new Error('扩展 SW 未注册，终止 E2E');

    const extId = extIdFromUrl(sw.url());
    check('解析到扩展 ID', !!extId, sw.url());
    console.log('  扩展 ID: ' + extId);

    // ---- 1) content-script 消息通道 ----
    console.log('== 1) content-script 消息通道 ==');
    const articlePage = await context.newPage();
    await articlePage.goto('http://' + HOST + ':' + PORT + '/article.html');
    await articlePage.waitForTimeout(600); // 等待 document_idle 注入

    await articlePage.evaluate(() => {
      const el = document.getElementById('term');
      const range = document.createRange();
      range.selectNodeContents(el);
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
      document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    });

    const ctxResp = await sw.evaluate(async () => {
      const tab = await findTabByPath('/article.html');
      if (!tab) return { ok: false, error: 'tab not found' };
      return chrome.tabs.sendMessage(tab.id, { type: 'GET_CONTEXT' });
    });
    check('GET_CONTEXT 返回 ok', ctxResp && ctxResp.ok === true, JSON.stringify(ctxResp));
    check('返回选词为 MCP', ctxResp && ctxResp.selection === 'MCP', ctxResp && ctxResp.selection);
    check('返回文章上下文 excerpt 非空', !!(ctxResp && ctxResp.context && ctxResp.context.excerpt), JSON.stringify(ctxResp && ctxResp.context));
    check('上下文走 article 语义化提取路径', !!(ctxResp && ctxResp.context && ctxResp.context.method.indexOf('selector:') === 0), ctxResp && ctxResp.context && ctxResp.context.method);
    await articlePage.close();

    // ---- 2) popup 页面渲染 ----
    console.log('== 2) popup 页面渲染 ==');
    const popupPage = await context.newPage();
    const pageErrors = [];
    popupPage.on('pageerror', (e) => pageErrors.push(String(e)));
    await popupPage.goto('chrome-extension://' + extId + '/popup/popup.html');
    await popupPage.waitForTimeout(600);
    const h1 = await popupPage.textContent('h1');
    check('popup 渲染出 ContextSense 标题', !!h1 && h1.indexOf('ContextSense') >= 0, h1);
    check('popup 无 JS 异常', pageErrors.length === 0, pageErrors.join('; '));
    await popupPage.close();

    // ---- 3) 模式二：立即渲染页面 ----
    console.log('== 3) 模式二填充（立即渲染） ==');
    const aiPage = await context.newPage();
    await aiPage.goto('http://' + HOST + ':' + PORT + '/ai-web.html');
    await aiPage.waitForTimeout(400);

    const fillResp = await sw.evaluate(async (prompt) => {
      const tab = await findTabByPath('/ai-web.html');
      if (!tab) return { ok: false, error: 'tab not found' };
      const results = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: globalThis.fillAndHighlight,
        args: [prompt]
      });
      return { filled: results[0] && results[0].result === true };
    }, '请解释术语「MCP」在这个语境下的含义。\n\n文章背景：测试正文');
    check('填充函数执行成功', fillResp && fillResp.filled === true, JSON.stringify(fillResp));

    const inputValue = await aiPage.$eval('#input', (el) => el.value);
    check('textarea 已填入问题', typeof inputValue === 'string' && inputValue.indexOf('MCP') >= 0, inputValue);
    const inputFired = await aiPage.evaluate(() => window.__inputFired);
    check('input 事件已派发（React 兼容）', inputFired > 0, 'fired=' + inputFired);
    const sentCount = await aiPage.evaluate(() => window.__sent);
    check('严禁自动点击：发送次数为 0', sentCount === 0, 'sent=' + sentCount);
    const btnState = await aiPage.evaluate(() => {
      const btn = document.getElementById('send');
      return btn.getAttribute('data-contextsense-highlighted') === 'true' &&
        btn.style.outline.indexOf('#10b981') >= 0;
    });
    check('发送按钮已高亮', btnState === true);
    const toastShown = await aiPage.evaluate(() => !!document.querySelector('[data-contextsense-toast]'));
    check('页面显示操作提示浮层', toastShown === true);
    await aiPage.close();

    // ---- 4) 模式二：SPA 延迟渲染 ----
    console.log('== 4) 模式二填充（SPA 延迟渲染） ==');
    const slowPage = await context.newPage();
    await slowPage.goto('http://' + HOST + ':' + PORT + '/ai-web-slow.html');

    const slowResp = await sw.evaluate(async (prompt) => {
      const tab = await findTabByPath('/ai-web-slow.html');
      if (!tab) return { ok: false, error: 'tab not found' };
      const results = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: globalThis.fillAndHighlight,
        args: [prompt]
      });
      return { filled: results[0] && results[0].result === true };
    }, 'SPA 延迟渲染测试问题');
    check('等待输入框出现后填充成功', slowResp && slowResp.filled === true, JSON.stringify(slowResp));

    const slowValue = await slowPage.$eval('#input', (el) => el.value);
    check('textarea 已填入问题（SPA）', slowValue === 'SPA 延迟渲染测试问题', slowValue);
    const slowSent = await slowPage.evaluate(() => window.__sent);
    check('严禁自动点击：发送次数为 0（SPA）', slowSent === 0, 'sent=' + slowSent);
    await slowPage.close();
  } finally {
    await browser.close();
    server.close();
  }

  console.log('\nE2E 结果：' + passed + ' 通过，' + failed + ' 失败');
  process.exit(failed > 0 ? 1 : 0);
})().catch((err) => {
  console.error('E2E 异常：', err);
  process.exit(1);
});
