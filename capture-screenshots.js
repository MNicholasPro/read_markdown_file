/* ============================================================
   capture-screenshots.js v2 — 自动化截图脚本（小红书宣传图）
   运行: npx electron capture-screenshots.js
   输出: docs/images/*.png
   v2: 全部使用 CDP Page.captureScreenshot（capturePage 会丢失
       <dialog> 顶层）；主题切换直接调 applyTheme；逐步断言状态。
   ============================================================ */
'use strict';

const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');

const OUT = path.join(__dirname, 'docs', 'images');
fs.mkdirSync(OUT, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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
  // 可见窗口：保证合成器持续产帧，CDP Page.captureScreenshot 才能稳定返回
  // （show:false 的隐藏窗口不产帧，CDP 截图会无限挂起；capturePage 又丢失 <dialog> 顶层）
  const win = new BrowserWindow({
    width: 1360,
    height: 860,
    show: true,
    frame: false,
    backgroundColor: '#f5f6f8',
    webPreferences: { nodeIntegration: true, contextIsolation: false },
  });

  const shot = async (name) => {
    if (!win.webContents.debugger.isAttached()) win.webContents.debugger.attach('1.3');
    const { data } = await Promise.race([
      win.webContents.debugger.sendCommand('Page.captureScreenshot', { format: 'png' }),
      sleep(15000).then(() => { throw new Error('CDP screenshot timeout: ' + name); }),
    ]);
    fs.writeFileSync(path.join(OUT, name), Buffer.from(data, 'base64'));
    console.log('saved:', name);
  };

  const js = (code) => win.webContents.executeJavaScript(code);

  win.loadFile('index.html');
  await waitUntil(win, 'document.readyState === "complete"');
  await sleep(800);

  // ---- 01 欢迎页 ----
  await shot('01-welcome.png');

  // ---- 历史铺垫：先开 sample.md，再开 demo.md ----
  const sample = path.join(__dirname, 'sample.md');
  await js(`loadFile(${JSON.stringify(sample)})`);
  await waitUntil(win, `document.querySelectorAll('#markdown-body .mermaid svg').length >= 2`);
  await sleep(300);

  const demo = path.join(__dirname, 'docs', 'demo.md');
  await js(`loadFile(${JSON.stringify(demo)})`);
  await waitUntil(win, `document.querySelectorAll('#markdown-body .mermaid svg').length >= 2`);
  await sleep(500);

  // 滚动一点，让进度条 / 目录高亮有状态
  await js(`document.getElementById('content-viewer').scrollTop = 420`);
  await sleep(400);

  // ---- 02 主界面（浅色）----
  const theme0 = await js(`document.body.getAttribute('data-theme')`);
  if (theme0 !== 'light') throw new Error('expect light theme, got ' + theme0);
  await shot('02-main-light.png');

  // ---- 03 文内搜索 ----
  await js(`
    document.getElementById('btn-search').click();
    document.getElementById('search-input').value = '阅读';
    runSearch('阅读');
  `);
  await sleep(600);
  const searchState = await js(`({
    visible: !document.getElementById('search-bar').hidden,
    hits: state.searchHits.length,
    count: document.getElementById('search-count').textContent,
  })`);
  console.log('search state:', JSON.stringify(searchState));
  if (!searchState.visible || searchState.hits === 0) throw new Error('search failed');
  await shot('03-search.png');
  await js(`document.getElementById('search-close').click()`);
  await sleep(200);

  // ---- 04 深色主题（直接调 applyTheme，滚动到代码高亮区）----
  await js(`applyTheme('dark')`);
  await sleep(800); // 等 0.4s 主题过渡 + 渲染
  await js(`
    const hs = Array.from(document.querySelectorAll('#markdown-body h2'));
    const target = hs.find(h => h.textContent.includes('代码语法高亮'));
    if (target) target.scrollIntoView({ block: 'start' });
  `);
  await sleep(500);
  const theme1 = await js(`document.body.getAttribute('data-theme')`);
  if (theme1 !== 'dark') throw new Error('expect dark theme, got ' + theme1);
  await shot('04-dark.png');
  await js(`applyTheme('light')`);
  await sleep(600);

  // ---- 05 Mermaid 全屏（流程图；解除 max-width 限制后按视口自适应缩放）----
  await js(`viewMermaidFullscreen(state.mermaidSources[0])`);
  await waitUntil(win, `document.querySelectorAll('#fullscreen-content .mermaid svg').length >= 1`);
  await sleep(400);
  await js(`(() => {
    const fig = document.querySelector('#fullscreen-content .mermaid');
    const svg = fig.querySelector('svg');
    const container = document.getElementById('fullscreen-content');
    fsView.scale = 1; fsView.panX = 0; fsView.panY = 0;
    fig.style.transform = 'none';
    // 解除 mermaid 注入的 max-width，按 viewBox 自然尺寸渲染
    const vb = svg.viewBox.baseVal;
    svg.setAttribute('width', vb.width);
    svg.setAttribute('height', vb.height);
    svg.style.maxWidth = 'none';
    const r = svg.getBoundingClientRect();
    // 缩放到视口高度的 85%（宽度溢出再按宽收窄）
    let scale = (container.clientHeight * 0.85) / r.height;
    if (r.width * scale > container.clientWidth * 0.92) {
      scale = (container.clientWidth * 0.92) / r.width;
    }
    fsView.scale = scale;
    updateFsTransform();
  })()`);
  await sleep(400);
  const dlgState = await js(`({
    open: document.getElementById('mermaid-fullscreen').open,
    svgs: document.querySelectorAll('#fullscreen-content svg').length,
  })`);
  console.log('dialog state:', JSON.stringify(dlgState));
  if (!dlgState.open || dlgState.svgs === 0) throw new Error('fullscreen dialog failed');
  await shot('05-mermaid-fullscreen.png');
  await js(`document.getElementById('mermaid-fullscreen').close()`);
  await sleep(300);

  // ---- 06 收藏到收藏夹 ----
  // localStorage 跨运行持久化：若此前已收藏则跳过点击，保证最终态确定
  const favBefore = await js(`document.getElementById('btn-favorite').classList.contains('is-fav')`);
  if (!favBefore) {
    await js(`document.getElementById('btn-favorite').click()`);
    await sleep(500);
  }
  const favState = await js(`({
    star: document.getElementById('btn-favorite').textContent,
    fav: document.getElementById('btn-favorite').classList.contains('is-fav'),
  })`);
  console.log('favorite state:', JSON.stringify(favState));
  if (!favState.fav) throw new Error('favorite failed');
  await shot('06-collections.png');

  console.log('ALL DONE');
  app.quit();
}).catch((e) => {
  console.error('CAPTURE FAILED:', e);
  app.exit(1);
});