/* E2E test: boots the real app, loads sample.md, and verifies the
   core reader features work in the live renderer. Run: npm run test:e2e */

const { app, BrowserWindow } = require('electron');
const path = require('path');
const assert = require('assert');

const sample = path.join(__dirname, '..', 'sample.md');
let win;
let failures = 0;

function ok(name, cond, extra) {
    if (cond) { console.log(`  ✓ ${name}`); }
    else { failures++; console.error(`  ✗ ${name}${extra ? ' — ' + extra : ''}`); }
}

app.whenReady().then(async () => {
    win = new BrowserWindow({
        show: false,
        width: 1100,
        height: 750,
        webPreferences: { nodeIntegration: true, contextIsolation: false },
    });

    const jsErrors = [];
    win.webContents.on('console-message', (_e, level, message) => {
        if (level >= 3) jsErrors.push(message); // error level and above
    });

    await win.loadFile(path.join(__dirname, '..', 'index.html'));
    await new Promise((r) => setTimeout(r, 1500));

    console.log('\nE2E tests against live renderer\n');

    // 1. Load the sample file through the app's own code path
    const loaded = await win.webContents.executeJavaScript(
        `loadFile(${JSON.stringify(sample)}).then(() => 'ok').catch((e) => 'ERR:' + e.message)`
    );
    ok('loadFile(sample.md) resolves', loaded === 'ok', loaded);
    await new Promise((r) => setTimeout(r, 2500)); // wait for mermaid

    // 2. Content rendered
    const h1 = await win.webContents.executeJavaScript(`document.querySelectorAll('#markdown-body h1').length`);
    ok('h1 rendered', h1 >= 1, `got ${h1}`);

    // 3. TOC built with ids
    const toc = await win.webContents.executeJavaScript(`({
        links: document.querySelectorAll('#toc a').length,
        withTarget: document.querySelectorAll('#toc a[data-target]').length,
        headingsHaveIds: [...document.querySelectorAll('#markdown-body h1,#markdown-body h2,#markdown-body h3')].every(h => h.id),
    })`);
    ok('TOC links built', toc.links >= 5, JSON.stringify(toc));
    ok('TOC links carry target ids', toc.withTarget === toc.links);
    ok('headings have anchor ids', toc.headingsHaveIds);

    // 4. Syntax highlighting applied
    const highlighted = await win.webContents.executeJavaScript(
        `document.querySelectorAll('#markdown-body pre code .hljs-keyword, #markdown-body pre code .hljs-string').length`
    );
    ok('highlight.js tokens present in code blocks', highlighted > 0, `got ${highlighted}`);

    // 5. Mermaid diagrams rendered to SVG
    const mermaid = await win.webContents.executeJavaScript(`({
        wrappers: document.querySelectorAll('.mermaid-wrapper').length,
        svgs: document.querySelectorAll('.mermaid-wrapper .mermaid svg').length,
        errors: document.querySelectorAll('.mermaid-error').length,
    })`);
    ok('mermaid wrappers created', mermaid.wrappers === 2, JSON.stringify(mermaid));
    ok('mermaid rendered to SVG', mermaid.svgs === 2, JSON.stringify(mermaid));
    ok('no mermaid syntax errors', mermaid.errors === 0);

    // 6. Search works
    const search = await win.webContents.executeJavaScript(`(() => {
        const input = document.getElementById('search-input');
        input.value = 'mermaid';
        input.dispatchEvent(new Event('input'));
        return new Promise((res) => setTimeout(() => res({
            hits: document.querySelectorAll('mark.search-hit').length,
            count: document.getElementById('search-count').textContent,
        }), 600));
    })()`);
    ok('search finds matches', search.hits > 0, JSON.stringify(search));
    ok('search counter shows position', /\d+ \/ \d+/.test(search.count), search.count);

    // 7. Theme toggle + persistence
    const theme = await win.webContents.executeJavaScript(`(() => {
        document.getElementById('btn-toggle-theme').click();
        const after = document.body.getAttribute('data-theme');
        const stored = localStorage.getItem('mpr-theme');
        document.getElementById('btn-toggle-theme').click();
        return { after, stored, back: document.body.getAttribute('data-theme') };
    })()`);
    ok('theme toggles to dark', theme.after === 'dark', JSON.stringify(theme));
    ok('theme persisted to localStorage', theme.stored === '"dark"');
    ok('theme toggles back to light', theme.back === 'light');

    // 8. Font size control
    const font = await win.webContents.executeJavaScript(`(() => {
        document.getElementById('btn-font-inc').click();
        document.getElementById('btn-font-inc').click();
        const v1 = localStorage.getItem('mpr-font-size');
        document.getElementById('btn-font-reset').click();
        return { afterInc: v1, afterReset: localStorage.getItem('mpr-font-size'),
                 css: getComputedStyle(document.documentElement).getPropertyValue('--reader-font-size').trim() };
    })()`);
    ok('font size increments persist', font.afterInc === '19', JSON.stringify(font));
    ok('font size resets', font.afterReset === '17');

    // 9. Word count / status bar
    const status = await win.webContents.executeJavaScript(`({
        file: document.getElementById('status-file').textContent,
        words: document.getElementById('status-words').textContent,
        reading: document.getElementById('status-reading').textContent,
    })`);
    ok('status bar shows filename', status.file === 'sample.md', JSON.stringify(status));
    ok('status bar shows word count', /字数/.test(status.words), status.words);
    ok('status bar shows reading time', /分钟/.test(status.reading), status.reading);

    // 10. Recent files recorded
    const recent = await win.webContents.executeJavaScript(`document.querySelectorAll('#recent-list button').length`);
    ok('recent files list populated', recent >= 1, `got ${recent}`);

    // 11. Mermaid export path renders an SVG string (no save dialog — stub the IPC)
    const exportSvg = await win.webContents.executeJavaScript(`(async () => {
        try {
            const svg = await renderMermaidToString('graph TD; A-->B;');
            return svg.includes('<svg') ? 'ok' : 'no-svg';
        } catch (e) { return 'ERR:' + e.message; }
    })()`);
    ok('mermaid.render produces SVG string', exportSvg === 'ok', exportSvg);

    // 12. No renderer console errors during the whole run
    ok('no renderer console errors', jsErrors.length === 0, jsErrors.join(' | '));

    // 13. Overlay regression: hidden elements must NOT be rendered (author
    // display rules override the UA [hidden] rule unless we force it).
    const overlay = await win.webContents.executeJavaScript(`(() => {
        const cs = (id) => getComputedStyle(document.getElementById(id)).display;
        const center = document.elementFromPoint(Math.floor(innerWidth / 2), Math.floor(innerHeight / 2));
        const lb = document.getElementById('lightbox');
        return {
            lightbox: cs('lightbox'),
            searchbar: cs('search-bar'),
            backtop: cs('btn-back-top'),
            centerBlockedByLightbox: !!(center && (center === lb || lb.contains(center))),
        };
    })()`);
    ok('lightbox not rendered while hidden', overlay.lightbox === 'none', JSON.stringify(overlay));
    ok('search bar not rendered while hidden', overlay.searchbar === 'none', JSON.stringify(overlay));
    ok('back-top not rendered while hidden', overlay.backtop === 'none', JSON.stringify(overlay));
    ok('no overlay blocks interaction at window center', !overlay.centerBlockedByLightbox);

    // 14. Lightbox open/close actually toggles visibility now
    const lbToggle = await win.webContents.executeJavaScript(`(() => {
        openLightbox('data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg" width="10" height="10"%3E%3C/svg%3E', '');
        const opened = getComputedStyle(document.getElementById('lightbox')).display !== 'none';
        closeLightbox();
        const closed = getComputedStyle(document.getElementById('lightbox')).display === 'none';
        return { opened, closed };
    })()`);
    ok('lightbox opens on demand', lbToggle.opened, JSON.stringify(lbToggle));
    ok('lightbox closes and stays closed', lbToggle.closed, JSON.stringify(lbToggle));

    // 15. Mermaid fullscreen dialog must show a visible, correctly-sized SVG.
    // Regression: mermaid measured layout while the dialog was still closed
    // (display:none) and produced a zero-size diagram.
    const fsTest = await win.webContents.executeJavaScript(`(async () => {
        const btn = document.querySelector('.mermaid-btn[data-action="fullscreen"]');
        if (!btn) return { error: 'no fullscreen button' };
        btn.click();
        await new Promise((r) => setTimeout(r, 1500));
        const dlg = document.getElementById('mermaid-fullscreen');
        const svg = dlg.querySelector('svg');
        const rect = svg ? svg.getBoundingClientRect() : null;
        const dlgRect = dlg.getBoundingClientRect();
        const result = {
            open: dlg.open,
            display: getComputedStyle(dlg).display,
            hasSvg: !!svg,
            svgW: rect ? Math.round(rect.width) : 0,
            svgH: rect ? Math.round(rect.height) : 0,
            dlgW: Math.round(dlgRect.width),
            dlgH: Math.round(dlgRect.height),
            errorMsg: dlg.querySelector('.mermaid-error') ? dlg.querySelector('.mermaid-error').textContent.slice(0, 80) : '',
        };
        dlg.close();
        return result;
    })()`);
    ok('fullscreen dialog opens', fsTest.open === true, JSON.stringify(fsTest));
    ok('fullscreen dialog is displayed', fsTest.display !== 'none', JSON.stringify(fsTest));
    ok('fullscreen SVG has real size', fsTest.svgW > 50 && fsTest.svgH > 50, JSON.stringify(fsTest));
    ok('no mermaid error in fullscreen', !fsTest.errorMsg, fsTest.errorMsg || '');

    // 16. Zoom/pan interaction: wheel zoom clamps at 20x, drag pans, dblclick resets
    const zoomTest = await win.webContents.executeJavaScript(`(async () => {
        // Test 15 closed the dialog (which clears content) — reopen it
        const btn = document.querySelector('.mermaid-btn[data-action="fullscreen"]');
        btn.click();
        await new Promise((r) => setTimeout(r, 1200));
        const content = document.getElementById('fullscreen-content');
        const fig = () => content.querySelector('.mermaid');
        const out = {};
        const fireWheel = (deltaY, cx, cy) => content.dispatchEvent(new WheelEvent('wheel', { deltaY, clientX: cx, clientY: cy, bubbles: true, cancelable: true }));
        const fireMouse = (type, x, y) => (type === 'mousedown' ? content : window).dispatchEvent(new MouseEvent(type, { clientX: x, clientY: y, button: 0, bubbles: true }));

        // Zoom in hard: scale must clamp at exactly 20 (string parsing, no regex escaping layers)
        const cx = Math.floor(innerWidth / 2), cy = Math.floor(innerHeight / 2);
        for (let i = 0; i < 60; i++) fireWheel(-120, cx + 100, cy);
        const t1 = fig().style.transform; // e.g. "translate(-12px, 0px) scale(20)"
        out.maxScale = parseFloat(t1.slice(t1.indexOf('scale(') + 6));

        // Drag pan moves the figure
        const before = fig().getBoundingClientRect();
        fireMouse('mousedown', cx, cy);
        fireMouse('mousemove', cx - 150, cy - 80);
        fireMouse('mouseup', cx - 150, cy - 80);
        const after = fig().getBoundingClientRect();
        out.panned = { dx: Math.round(after.left - before.left), dy: Math.round(after.top - before.top) };

        // Double-click resets zoom + pan
        content.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
        out.resetTransform = fig().style.transform;

        document.getElementById('mermaid-fullscreen').close();
        return out;
    })()`);
    ok('wheel zoom clamps at 20x max', zoomTest.maxScale === 20, JSON.stringify(zoomTest));
    ok('drag pans the diagram', Math.abs(zoomTest.panned.dx + 150) < 3 && Math.abs(zoomTest.panned.dy + 80) < 3, JSON.stringify(zoomTest));
    ok('double-click resets transform', zoomTest.resetTransform.includes('scale(1)') && zoomTest.resetTransform.includes('translate(0px, 0px)'), zoomTest.resetTransform);

    console.log(`\n${failures === 0 ? 'ALL E2E TESTS PASSED' : failures + ' E2E FAILURES'}`);
    app.exit(failures ? 1 : 0);
});