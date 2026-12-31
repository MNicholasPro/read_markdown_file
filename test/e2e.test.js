/* E2E test: boots the real app, loads sample.md, and verifies the
   core reader features work in the live renderer. Run: npm run test:e2e */

const { app, BrowserWindow } = require('electron');
const path = require('path');
const assert = require('assert');

// Fail fast instead of hanging if a renderer-side rejection escapes a step
process.on('unhandledRejection', (reason) => {
    console.error('\nUNHANDLED REJECTION in harness:', reason);
    app.exit(1);
});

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

    // 8b. Sidebar toggle regression: the ☰ button sits inside the title bar's
    // -webkit-app-region: drag area. Without an explicit no-drag on the button,
    // real mouse clicks are swallowed by the window-drag hit-test and the
    // handler never fires. Assert both the CSS escape hatch and the JS wiring.
    const sidebar = await win.webContents.executeJavaScript(`(() => {
        const btn = document.getElementById('btn-sidebar');
        const region = getComputedStyle(btn).getPropertyValue('-webkit-app-region').trim();
        const wasHidden = document.body.classList.contains('sidebar-hidden');
        btn.click();
        const afterFirst = document.body.classList.contains('sidebar-hidden');
        btn.click();
        const afterSecond = document.body.classList.contains('sidebar-hidden');
        return { region, wasHidden, afterFirst, afterSecond };
    })()`);
    ok('sidebar button escapes the window drag region', sidebar.region === 'no-drag', JSON.stringify(sidebar));
    ok('sidebar button click hides then restores sidebar', sidebar.afterFirst !== sidebar.wasHidden && sidebar.afterSecond === sidebar.wasHidden, JSON.stringify(sidebar));

    // 9. Word count / status bar
    const status = await win.webContents.executeJavaScript(`({
        file: document.getElementById('status-file').textContent,
        words: document.getElementById('status-words').textContent,
        reading: document.getElementById('status-reading').textContent,
    })`);
    ok('status bar shows filename', status.file === 'sample.md', JSON.stringify(status));
    ok('status bar shows word count', /字数/.test(status.words), status.words);
    ok('status bar shows reading time', /分钟/.test(status.reading), status.reading);

    // 10. History & collections library
    const lib = await win.webContents.executeJavaScript(`(async () => {
        // Clean slate for determinism (E2E may run against a persisted profile)
        localStorage.removeItem('mpr-history');
        localStorage.removeItem('mpr-favorites');
        localStorage.removeItem('mpr-collections');
        localStorage.removeItem('mpr-active-collection');
        localStorage.removeItem('mpr-readpos');
        state.activeCollectionId = 'default';
        renderLibrary();
        updateFavoriteButton();

        const out = {};
        out.historyEmpty = document.querySelectorAll('#recent-list .lib-item').length === 0;
        out.favEmptyHintVisible = !document.getElementById('favorites-empty').hidden;
        // Disabled-state wiring: simulate "no file open"
        const savedPath = state.filePath;
        state.filePath = null;
        updateFavoriteButton();
        out.favBtnDisabled = document.getElementById('btn-favorite').disabled;
        state.filePath = savedPath;
        updateFavoriteButton();

        // Open the file → history entry appears with meta time, fav button enables
        return loadFile(${JSON.stringify(sample)}).then(async () => {
            const items = document.querySelectorAll('#recent-list .lib-item');
            out.historyCount = items.length;
            out.historyHasMeta = !!(items[0] && items[0].querySelector('.lib-meta') && items[0].querySelector('.lib-meta').textContent);
            out.historyActive = !!(items[0] && items[0].classList.contains('lib-active'));
            out.favBtnEnabled = !document.getElementById('btn-favorite').disabled;

            // Favorite via title-bar button → goes into the active (default) collection
            document.getElementById('btn-favorite').click();
            out.favCount = document.querySelectorAll('#favorites-list .lib-item').length;
            out.favStarred = document.getElementById('btn-favorite').textContent === '★';
            out.favStored = (() => {
                const cols = JSON.parse(localStorage.getItem('mpr-collections') || '[]');
                const def = cols.find((c) => c.id === 'default');
                return !!(def && def.paths.length === 1);
            })();
            out.tabCount = document.querySelectorAll('#collection-tabs .collection-tab:not(.add)').length;
            out.defaultTabActive = !!document.querySelector('#collection-tabs .collection-tab.active');

            // Unfavorite via the star inside the history row
            items[0].querySelector('.lib-star').click();
            out.favRemoved = document.querySelectorAll('#favorites-list .lib-item').length === 0;
            out.favUnstarred = document.getElementById('btn-favorite').textContent === '☆';

            // Re-favorite, then test filter box
            document.getElementById('btn-favorite').click();
            const filter = document.getElementById('lib-filter');
            filter.value = 'nomatchxyz';
            filter.dispatchEvent(new Event('input'));
            out.filterHides = document.querySelectorAll('#recent-list .lib-item').length === 0;
            filter.value = 'sample';
            filter.dispatchEvent(new Event('input'));
            out.filterShows = document.querySelectorAll('#recent-list .lib-item').length === 1;
            filter.value = '';
            filter.dispatchEvent(new Event('input'));

            // Missing-file entry gets lib-missing class
            LS.set('mpr-history', Library.recordOpen(getHistory(), 'Z:\\\\no-such-file-xyz.md'));
            renderHistoryList();
            const missing = document.querySelector('#recent-list .lib-item.lib-missing');
            out.missingMarked = !!missing;
            out.missingMeta = !!(missing && missing.querySelector('.lib-meta').textContent === '已失效');

            // Remove entry via ✕ button
            const before = JSON.parse(localStorage.getItem('mpr-history')).length;
            missing.querySelector('.lib-remove').click();
            out.removeWorks = JSON.parse(localStorage.getItem('mpr-history')).length === before - 1;

            // Reading position persistence (poll: rAF + 400ms debounce in app).
            // Use behavior:'instant' everywhere — the viewer's CSS scroll-behavior
            // is smooth, and a lingering animation would re-scroll after cleanup.
            const viewer = document.getElementById('content-viewer');
            viewer.scrollTo({ top: Math.floor((viewer.scrollHeight - viewer.clientHeight) / 2), behavior: 'instant' });
            viewer.dispatchEvent(new Event('scroll'));
            const poll = (fn, timeout) => new Promise((res) => {
                const t0 = Date.now();
                const tick = () => {
                    let v;
                    try { v = fn(); } catch { v = false; }
                    if (v || Date.now() - t0 > timeout) res(v);
                    else setTimeout(tick, 100);
                };
                tick();
            });
            out.posSaved = await poll(() => {
                const pos = JSON.parse(localStorage.getItem('mpr-readpos') || '{}');
                const keys = Object.keys(pos);
                return keys.length >= 1 && typeof pos[keys[0]] === 'number';
            }, 3000);

            // Leave the viewer at the top so later overlay tests see the pristine state.
            // The app hides #btn-back-top inside a rAF scroll callback, and frames are
            // throttled in a show:false window — poll instead of fixed-sleeping.
            viewer.scrollTo({ top: 0, behavior: 'instant' });
            viewer.dispatchEvent(new Event('scroll'));
            const pollTop = (fn, timeout) => new Promise((res) => {
                const t0 = Date.now();
                const tick = () => {
                    let v;
                    try { v = fn(); } catch { v = false; }
                    if (v || Date.now() - t0 > timeout) res(v);
                    else setTimeout(tick, 100);
                };
                tick();
            });
            await pollTop(() => document.getElementById('btn-back-top').hidden === true, 3000);
            return out;
        });
    })()`);
    ok('history starts empty', lib.historyEmpty, JSON.stringify(lib));
    ok('favorites empty hint visible', lib.favEmptyHintVisible);
    ok('favorite button disabled without file', lib.favBtnDisabled);
    ok('history entry recorded on open', lib.historyCount >= 1, `got ${lib.historyCount}`);
    ok('history entry shows relative time', lib.historyHasMeta);
    ok('current file highlighted in history', lib.historyActive);
    ok('favorite button enables with file open', lib.favBtnEnabled);
    ok('favorite adds to favorites list', lib.favCount === 1, JSON.stringify(lib));
    ok('favorite button shows ★ when starred', lib.favStarred);
    ok('favorite persisted to collections storage', lib.favStored);
    ok('collection tabs rendered with default active', lib.tabCount >= 1 && lib.defaultTabActive, JSON.stringify(lib));
    ok('unfavorite via history star works', lib.favRemoved && lib.favUnstarred);
    ok('history filter hides non-matches', lib.filterHides);
    ok('history filter shows matches', lib.filterShows);
    ok('missing file entry marked', lib.missingMarked && lib.missingMeta);
    ok('history entry removal works', lib.removeWorks);
    ok('reading position saved on scroll', lib.posSaved, JSON.stringify(lib));

    // 10b. Custom collections: create → favorite into → rename → delete → persistence
    const cols = await win.webContents.executeJavaScript(`(async () => {
        const out = {};
        // Create a collection through the real UI flow (prompt bar + Enter)
        document.getElementById('btn-new-collection').click();
        out.promptVisible = !document.getElementById('collection-prompt').hidden;
        const input = document.getElementById('collection-prompt-input');
        input.value = '测试收藏夹';
        input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
        out.created = JSON.parse(localStorage.getItem('mpr-collections') || '[]').some((c) => c.name === '测试收藏夹');
        out.promptHiddenAfter = document.getElementById('collection-prompt').hidden;
        out.tabAdded = document.querySelectorAll('#collection-tabs .collection-tab:not(.add)').length === 2;

        // The new collection becomes active; favorite the open file into it
        const favBtn = document.getElementById('btn-favorite');
        out.newTabActive = !!document.querySelector('#collection-tabs .collection-tab.active');
        out.newTabName = document.querySelector('#collection-tabs .collection-tab.active') ? document.querySelector('#collection-tabs .collection-tab.active').textContent : '';
        favBtn.click(); // should ADD to active collection (it was favorited in default earlier, but active is now the new one → ☆ state)
        out.memberAfterClick1 = (() => {
            const c = JSON.parse(localStorage.getItem('mpr-collections')).find((x) => x.name === '测试收藏夹');
            return c ? c.paths.length : -1;
        })();
        favBtn.click(); // toggle off
        out.memberAfterClick2 = (() => {
            const c = JSON.parse(localStorage.getItem('mpr-collections')).find((x) => x.name === '测试收藏夹');
            return c ? c.paths.length : -1;
        })();
        favBtn.click(); // back on, leave 1 member for rename/delete checks
        out.listShowsMember = document.querySelectorAll('#favorites-list .lib-item').length;

        // Duplicate name is rejected (prompt stays open so the user can fix it)
        const before = JSON.parse(localStorage.getItem('mpr-collections')).length;
        startNewCollection();
        input.value = '测试收藏夹';
        input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
        out.dupRejected = JSON.parse(localStorage.getItem('mpr-collections')).length === before
            && !document.getElementById('collection-prompt').hidden;
        hideCollectionPrompt();

        // Rename via Library (context menu path is covered by unit tests in smoke)
        const targetId = JSON.parse(localStorage.getItem('mpr-collections')).find((c) => c.name === '测试收藏夹').id;
        setCollections(Library.renameCollection(getCollections(), targetId, '改名后'));
        renderCollections();
        out.renamed = JSON.parse(localStorage.getItem('mpr-collections')).some((c) => c.name === '改名后');

        // Delete via confirmation dialog: confirm button removes the collection
        const delCollection = { id: targetId, name: '改名后', paths: [] };
        showDeleteCollectionDialog(delCollection);
        out.dialogVisible = !!deleteDialogEl && deleteDialogEl.querySelector('.confirm-dialog') !== null;
        out.dialogText = deleteDialogEl ? deleteDialogEl.textContent : '';
        // Cancel keeps the collection
        deleteDialogEl.querySelector('[data-action="cancel"]').click();
        out.cancelKeeps = !!JSON.parse(localStorage.getItem('mpr-collections')).some((c) => c.id === targetId) && !deleteDialogEl;
        // Reopen, confirm via Escape-free path: click the danger button
        showDeleteCollectionDialog(delCollection);
        deleteDialogEl.querySelector('[data-action="confirm"]').click();
        out.deleted = !JSON.parse(localStorage.getItem('mpr-collections')).some((c) => c.id === targetId);
        out.dialogClosedAfterConfirm = !deleteDialogEl;
        out.activeFellBack = state.activeCollectionId === 'default' || JSON.parse(localStorage.getItem('mpr-collections')).some((c) => c.id === state.activeCollectionId);

        // Legacy flat favorites migration
        localStorage.setItem('mpr-favorites', JSON.stringify(['C:\\\\legacy-a.md', 'C:\\\\legacy-b.md']));
        localStorage.removeItem('mpr-collections');
        localStorage.removeItem('mpr-active-collection');
        state.activeCollectionId = 'default';
        migrateLegacyFavorites();
        const migrated = JSON.parse(localStorage.getItem('mpr-collections') || '[]');
        out.migrated = migrated.length === 1 && migrated[0].id === 'default' && migrated[0].paths.length === 2;
        out.legacyKeyRemoved = localStorage.getItem('mpr-favorites') === null;

        // Clean up test state
        localStorage.removeItem('mpr-collections');
        localStorage.removeItem('mpr-active-collection');
        state.activeCollectionId = 'default';
        renderLibrary();
        updateFavoriteButton();
        return out;
    })()`);
    ok('collection prompt opens', cols.promptVisible);
    ok('collection created via prompt', cols.created);
    ok('prompt hides after commit', cols.promptHiddenAfter);
    ok('new collection tab added', cols.tabAdded);
    ok('new collection becomes active', cols.newTabActive && cols.newTabName === '测试收藏夹', JSON.stringify(cols));
    ok('favorite toggles membership in active collection', cols.memberAfterClick1 === 1 && cols.memberAfterClick2 === 0, JSON.stringify(cols));
    ok('active collection list reflects membership', cols.listShowsMember === 1, JSON.stringify(cols));
    ok('duplicate collection name rejected', cols.dupRejected);
    ok('collection rename works', cols.renamed);
    ok('delete confirmation dialog opens with collection name', cols.dialogVisible && cols.dialogText.includes('改名后'), JSON.stringify(cols));
    ok('cancel keeps the collection', cols.cancelKeeps);
    ok('collection delete via dialog confirm works', cols.deleted && cols.dialogClosedAfterConfirm && cols.activeFellBack);
    ok('legacy flat favorites migrate to default collection', cols.migrated && cols.legacyKeyRemoved, JSON.stringify(cols));

    // 11. Mermaid export path renders an SVG string (no save dialog — stub the IPC)
    const exportSvg = await win.webContents.executeJavaScript(`(async () => {
        try {
            const svg = await renderMermaidToString('graph TD; A-->B;');
            return svg.includes('<svg') ? 'ok' : 'no-svg';
        } catch (e) { return 'ERR:' + e.message; }
    })()`);
    ok('mermaid.render produces SVG string', exportSvg === 'ok', exportSvg);

    // 11b. PNG rasterization regression: mermaid SVGs embed <foreignObject>
    // labels; rasterizing such an SVG via a blob: URL taints the canvas
    // (SecurityError on toBlob). The export path must go through data: URLs
    // and yield a real PNG at the diagram's native size (viewBox × scale),
    // with the aspect ratio preserved — no stretching into a default canvas.
    const png = await win.webContents.executeJavaScript(`(async () => {
        try {
            const src = 'flowchart TD; A[开始]-->B{判断}; B-->|是|C[好]; B-->|否|D[坏];';
            const svg = await renderMermaidToString(src);
            const vb = svg.match(/viewBox="([^"]+)"/)[1].split(/[\\s,]+/).map(Number);
            const native = { w: vb[2], h: vb[3] };
            const blob = await rasterizeSvgToPng(svg, 1);
            const buf = Buffer.from(await blob.arrayBuffer());
            const w = buf.readUInt32BE(16), h = buf.readUInt32BE(20);
            // aspect ratio must match the viewBox (within 1px rounding)
            const aspectOk = Math.abs(w / h - native.w / native.h) < 0.01;
            return {
                magic: buf.slice(0, 8).toString('hex') === '89504e470d0a1a0a',
                size: buf.length,
                type: blob.type,
                w, h,
                nativeW: Math.round(native.w), nativeH: Math.round(native.h),
                aspectOk,
            };
        } catch (e) { return { error: e.message }; }
    })()`);
    ok('PNG export rasterizes without tainted-canvas error', png.magic === true && png.size > 500 && !png.error, JSON.stringify(png));
    ok('rasterized blob is image/png', png.type === 'image/png', png.type || '');
    ok('PNG exports at native diagram size (no default-canvas fallback)',
        !png.error && Math.abs(png.w - png.nativeW) <= 1 && Math.abs(png.h - png.nativeH) <= 1 && png.aspectOk,
        JSON.stringify(png));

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

    // The dialog close event fires asynchronously (queued task) — let it land
    // before test 16 reopens the dialog, otherwise it clears test 16's figure.
    await new Promise((r) => setTimeout(r, 200));

    // 16. Zoom/pan interaction: wheel zoom clamps at 20x, drag pans, dblclick resets
    const zoomTest = await win.webContents.executeJavaScript(`(async () => {
        // Test 15 closed the dialog (which clears content) — reopen it
        const btn = document.querySelector('.mermaid-btn[data-action="fullscreen"]');
        btn.click();
        // Poll until mermaid has rendered the figure (fixed sleeps are racy under load)
        const content = document.getElementById('fullscreen-content');
        const fig = () => content.querySelector('.mermaid');
        const t0 = Date.now();
        while (!fig() && Date.now() - t0 < 10000) await new Promise((r) => setTimeout(r, 100));
        const out = {};
        const fireWheel = (deltaY, cx, cy) => content.dispatchEvent(new WheelEvent('wheel', { deltaY, clientX: cx, clientY: cy, bubbles: true, cancelable: true }));
        const fireMouse = (type, x, y) => (type === 'mousedown' ? content : window).dispatchEvent(new MouseEvent(type, { clientX: x, clientY: y, button: 0, bubbles: true }));

        // Zoom in hard: scale must clamp at exactly 20 (string parsing, no regex escaping layers)
        const cx = Math.floor(innerWidth / 2), cy = Math.floor(innerHeight / 2);
        for (let i = 0; i < 60; i++) fireWheel(-120, cx + 100, cy);
        // .mermaid has a 0.1s transform transition — let it settle before measuring
        // rects, otherwise the before-rect captures a mid-animation state and the
        // pan delta is polluted by the scale interpolation.
        await new Promise((r) => setTimeout(r, 250));
        const t1 = fig().style.transform; // e.g. "translate(-12px, 0px) scale(20)"
        out.maxScale = parseFloat(t1.slice(t1.indexOf('scale(') + 6));

        // Drag pan moves the figure. NOTE: in a show:false window frames are not
        // rendered, so the CSS transform transition never advances and rects stay
        // stale — disable the transition so computed transform == style transform.
        fig().style.transition = 'none';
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