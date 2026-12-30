/* 诊断 + 重截 05：全屏 Mermaid */
'use strict';
const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');

const OUT = path.join(__dirname, 'docs', 'images');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitUntil(win, expr, timeout = 20000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    try { if (await win.webContents.executeJavaScript(expr)) return true; } catch {}
    await sleep(150);
  }
  throw new Error('timeout: ' + expr);
}

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    width: 1360, height: 860, show: false, frame: false,
    backgroundColor: '#f5f6f8',
    webPreferences: { nodeIntegration: true, contextIsolation: false },
  });
  win.loadFile('index.html');
  await waitUntil(win, 'document.readyState === "complete"');
  await sleep(500);

  const demo = path.join(__dirname, 'docs', 'demo.md');
  await win.webContents.executeJavaScript(`loadFile(${JSON.stringify(demo)})`);
  await waitUntil(win, `document.querySelectorAll('#markdown-body .mermaid svg').length >= 2`);
  await sleep(400);

  await win.webContents.executeJavaScript(`viewMermaidFullscreen(state.mermaidSources[0])`);
  await waitUntil(win, `document.querySelectorAll('#fullscreen-content .mermaid svg').length >= 1`);
  await sleep(500);

  const diag = await win.webContents.executeJavaScript(`(() => {
    const d = document.getElementById('mermaid-fullscreen');
    const cs = getComputedStyle(d);
    const r = d.getBoundingClientRect();
    const fig = document.querySelector('#fullscreen-content .mermaid');
    const fr = fig ? fig.getBoundingClientRect() : null;
    const svg = fig ? fig.querySelector('svg') : null;
    const sr = svg ? svg.getBoundingClientRect() : null;
    return {
      theme: document.body.getAttribute('data-theme'),
      open: d.open,
      dialogDisplay: cs.display, dialogBg: cs.backgroundColor,
      dialogRect: [r.x, r.y, r.width, r.height],
      figRect: fr ? [fr.x, fr.y, fr.width, fr.height] : null,
      svgRect: sr ? [sr.x, sr.y, sr.width, sr.height] : null,
      svgCount: document.querySelectorAll('#fullscreen-content svg').length,
      bodyChildCount: document.body.children.length,
    };
  })()`);
  console.log('DIAG:', JSON.stringify(diag, null, 2));

  // capturePage 方式
  const img1 = await win.webContents.capturePage();
  fs.writeFileSync(path.join(OUT, '05-mermaid-fullscreen.png'), img1.toPNG());
  console.log('capturePage saved:', img1.getSize());

  // CDP 截图方式对比
  const { data } = await win.webContents.debugger
    ? Promise.resolve({ data: null }) : Promise.resolve({ data: null });
  try {
    win.webContents.debugger.attach('1.3');
    const { data } = await win.webContents.debugger.sendCommand('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(OUT, '05b-cdp.png'), Buffer.from(data, 'base64'));
    console.log('CDP saved');
    win.webContents.debugger.detach();
  } catch (e) { console.log('CDP failed:', e.message); }

  app.quit();
}).catch((e) => { console.error('FAILED:', e); app.exit(1); });