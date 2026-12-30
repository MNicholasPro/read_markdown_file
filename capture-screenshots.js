/* ============================================================
   capture-screenshots.js — 自动化截图脚本（用于小红书宣传图）
   运行: npx electron capture-screenshots.js
   输出: docs/images/*.png
   ============================================================ */
'use strict';

const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');

const OUT = path.join(__dirname, 'docs', 'images');
fs.mkdirSync(OUT, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function capture(win, name) {
  const img = await win.webContents.capturePage();
  const file = path.join(OUT, name);
  fs.writeFileSync(file, img.toPNG());
  console.log('saved:', name, img.getSize().width + 'x' + img.getSize().height);
}

async function waitUntil(win, expr, timeout = 20000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    try {
      if (await win.webContents.executeJavaScript(expr)) return true;
    } catch { /* retry */ }
    await sleep(150);
  }
  throw new Error('waitUntil timeout: ' + expr);
}

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    width: 1360,
    height: 860,
    show: false,
    frame: false,
    backgroundColor: '#f5f6f8',
    webPreferences: { nodeIntegration: true, contextIsolation: false },
  });

  win.loadFile('index.html');
  await waitUntil(win, 'document.readyState === "complete"');
  await sleep(600);

  // ---- 01 欢迎页 ----
  await capture(win, '01-welcome.png');

  // ---- 打开 sample.md（制造历史记录），再打开 demo.md ----
  const sample = path.join(__dirname, 'sample.md');
  await win.webContents.executeJavaScript(`loadFile(${JSON.stringify(sample)})`);
  await waitUntil(win, `document.querySelectorAll('#markdown-body .mermaid svg').length >= 2`);
  await sleep(300);

  const demo = path.join(__dirname, 'docs', 'demo.md');
  await win.webContents.executeJavaScript(`loadFile(${JSON.stringify(demo)})`);
  await waitUntil(win, `document.querySelectorAll('#markdown-body .mermaid svg').length >= 2`);
  await sleep(500);

  // 滚动一点，让进度条/目录高亮有状态
  await win.webContents.executeJavaScript(
    `document.getElementById('content-viewer').scrollTop = 420`);
  await sleep(400);

  // ---- 02 主界面（浅色主题，含大纲/进度/字数）----
  await capture(win, '02-main-light.png');

  // ---- 03 文内搜索 ----
  await win.webContents.executeJavaScript(`
    document.getElementById('btn-search').click();
    const inp = document.getElementById('search-input');
    inp.value = 'Mermaid';
    inp.dispatchEvent(new Event('input', { bubbles: true }));
  `);
  await sleep(700);
  await capture(win, '03-search.png');
  await win.webContents.executeJavaScript(`document.getElementById('search-close').click()`);
  await sleep(200);

  // ---- 04 深色主题 ----
  await win.webContents.executeJavaScript(
    `document.getElementById('btn-toggle-theme').click()`);
  await sleep(600);
  await capture(win, '04-dark.png');
  await win.webContents.executeJavaScript(
    `document.getElementById('btn-toggle-theme').click()`); // 回到浅色
  await sleep(400);

  // ---- 05 Mermaid 全屏 ----
  await win.webContents.executeJavaScript(`viewMermaidFullscreen(state.mermaidSources[0])`);
  await waitUntil(win, `document.querySelectorAll('#fullscreen-content .mermaid svg').length >= 1`);
  await sleep(400);
  await capture(win, '05-mermaid-fullscreen.png');
  await win.webContents.executeJavaScript(`document.getElementById('mermaid-fullscreen').close()`);
  await sleep(300);

  // ---- 06 收藏到收藏夹 ----
  await win.webContents.executeJavaScript(`document.getElementById('btn-favorite').click()`);
  await sleep(400);
  await capture(win, '06-collections.png');

  console.log('ALL DONE');
  app.quit();
}).catch((e) => {
  console.error('CAPTURE FAILED:', e);
  app.exit(1);
});