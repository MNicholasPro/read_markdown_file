/* ============================================================
   Markdown Pro Reader — renderer
   Features: open/drag-drop/CLI, recent files, TOC + scrollspy,
   in-document search, syntax highlighting, mermaid (fullscreen,
   PNG/SVG export), reading progress, word count, font sizing,
   themes, lightbox, HTML export, print, toasts.
   ============================================================ */

'use strict';

const { ipcRenderer } = require('electron');
const path = require('path');
const fs = require('fs');

// highlight.js via CJS (nodeIntegration is enabled)
let hljs = null;
try { hljs = require('highlight.js'); } catch (e) { console.warn('highlight.js unavailable:', e.message); }

/* ---------------- State ---------------- */

const state = {
    filePath: null,
    rawMarkdown: '',
    mermaidSources: [],   // source text per .mermaid element, in document order
    searchHits: [],
    searchIndex: -1,
    fontSize: 17,
};

const LS = {
    get(key, fallback) {
        try { const v = localStorage.getItem(key); return v === null ? fallback : JSON.parse(v); }
        catch { return fallback; }
    },
    set(key, value) {
        try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* quota */ }
    },
};

/* ---------------- DOM helpers ---------------- */

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => Array.from(document.querySelectorAll(sel));

function toast(message, type = 'info', duration = 2600) {
    const el = document.createElement('div');
    el.className = `toast toast-${type}`;
    el.textContent = message;
    $('#toasts').appendChild(el);
    setTimeout(() => {
        el.classList.add('fade-out');
        setTimeout(() => el.remove(), 320);
    }, duration);
}

function escapeHtml(text) {
    return String(text).replace(/[&<>"']/g, (m) => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;',
    }[m]));
}

function baseName(p) { return p ? path.basename(p) : ''; }

/* ============================================================
   Window controls
   ============================================================ */

$('#btn-minimize').onclick = () => ipcRenderer.send('window-control', 'minimize');
$('#btn-maximize').onclick = () => ipcRenderer.send('window-control', 'maximize');
$('#btn-close').onclick = () => ipcRenderer.send('window-control', 'close');

/* ============================================================
   Theme & appearance (persisted)
   ============================================================ */

function applyTheme(theme) {
    document.body.setAttribute('data-theme', theme);
    LS.set('mpr-theme', theme);
}

function applyHue(hue) {
    document.documentElement.style.setProperty('--primary-hue', hue);
    LS.set('mpr-hue', hue);
}

function applyFontSize(px) {
    state.fontSize = Math.min(30, Math.max(11, px));
    document.documentElement.style.setProperty('--reader-font-size', state.fontSize + 'px');
    $('#font-size-label').textContent = state.fontSize + 'px';
    LS.set('mpr-font-size', state.fontSize);
}

$('#btn-toggle-theme').onclick = () => {
    const next = document.body.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
    applyTheme(next);
};

$('#bg-hue').oninput = (e) => applyHue(e.target.value);

$('#btn-random-bg').onclick = () => {
    const hue = Math.floor(Math.random() * 360);
    $('#bg-hue').value = hue;
    applyHue(hue);
};

$('#btn-font-inc').onclick = () => applyFontSize(state.fontSize + 1);
$('#btn-font-dec').onclick = () => applyFontSize(state.fontSize - 1);
$('#btn-font-reset').onclick = () => applyFontSize(17);

$('#btn-sidebar').onclick = () => document.body.classList.toggle('sidebar-hidden');

/* Restore persisted settings */
(function restoreSettings() {
    applyTheme(LS.get('mpr-theme', 'light'));
    const hue = LS.get('mpr-hue', 210);
    $('#bg-hue').value = hue;
    applyHue(hue);
    applyFontSize(LS.get('mpr-font-size', 17));
})();

/* ============================================================
   Markdown configuration
   ============================================================ */

marked.use({
    gfm: true,
    breaks: false,
});

/* ============================================================
   Mermaid
   ============================================================ */

function mermaidTheme() {
    return document.body.getAttribute('data-theme') === 'dark' ? 'dark' : 'default';
}

function initMermaid() {
    mermaid.initialize({
        startOnLoad: false,
        theme: mermaidTheme(),
        securityLevel: 'loose',
        fontFamily: "'Segoe UI', 'Microsoft YaHei', sans-serif",
    });
}

/* Render every .mermaid element in the document (idempotent; safe to re-call after theme change). */
async function renderMermaidBlocks(container) {
    const blocks = container.querySelectorAll('.mermaid:not([data-processed="true"])');
    if (!blocks.length) return;

    // Reset blocks so mermaid re-processes them (needed on theme change)
    blocks.forEach((el) => {
        el.removeAttribute('data-processed');
        el.innerHTML = '';
        el.textContent = el.dataset.source || el.textContent;
    });

    try {
        await mermaid.run({ nodes: Array.from(blocks) });
    } catch (err) {
        // mermaid.run throws on the first invalid diagram; fall back per-block
        console.error('mermaid batch render failed, trying blocks individually:', err);
        for (const el of blocks) {
            try {
                el.removeAttribute('data-processed');
                el.innerHTML = '';
                el.textContent = el.dataset.source || '';
                await mermaid.run({ nodes: [el] });
            } catch (e) {
                el.innerHTML = `<div class="mermaid-error">Diagram syntax error:\n${escapeHtml(e.message || String(e))}</div>`;
            }
        }
    }
}

/* Collect mermaid source from rendered <pre><code class="language-mermaid"> blocks
   and replace them with interactive wrappers. */
function extractMermaidBlocks(root) {
    state.mermaidSources = [];
    const codes = root.querySelectorAll('pre > code.language-mermaid, pre > code.mermaid');

    codes.forEach((code, idx) => {
        const pre = code.parentElement;
        const source = code.textContent;
        state.mermaidSources.push(source);

        const wrapper = document.createElement('div');
        wrapper.className = 'mermaid-wrapper';

        const controls = document.createElement('div');
        controls.className = 'mermaid-controls';
        controls.innerHTML = `
            <button class="mermaid-btn" data-action="fullscreen" data-idx="${idx}" title="全屏查看">🔍 全屏</button>
            <button class="mermaid-btn" data-action="png" data-idx="${idx}" title="导出 PNG">🖼️ PNG</button>
            <button class="mermaid-btn" data-action="svg" data-idx="${idx}" title="导出 SVG">📐 SVG</button>
        `;

        const figure = document.createElement('div');
        figure.className = 'mermaid';
        figure.dataset.source = source;
        figure.textContent = source;

        wrapper.appendChild(controls);
        wrapper.appendChild(figure);
        pre.replaceWith(wrapper);
    });
}

/* Delegated clicks for mermaid controls */
document.addEventListener('click', async (e) => {
    const btn = e.target.closest('.mermaid-btn');
    if (!btn) return;
    const idx = Number(btn.dataset.idx);
    const source = state.mermaidSources[idx];
    if (source == null) return;

    const action = btn.dataset.action;
    if (action === 'fullscreen') await viewMermaidFullscreen(source);
    else if (action === 'png') await exportMermaid('png', source, btn);
    else if (action === 'svg') await exportMermaid('svg', source, btn);
});

/* ---- Fullscreen dialog: wheel zoom (cursor-anchored), drag-to-pan, dblclick reset ---- */

const fullscreenDialog = $('#mermaid-fullscreen');
const fullscreenContent = $('#fullscreen-content');

const FS_MAX_SCALE = 20;   // was 6 — deep zoom needed to inspect diagram details
const FS_MIN_SCALE = 0.2;

const fsView = { scale: 1, panX: 0, panY: 0, dragging: false, dragStart: null };

function fsFigure() { return fullscreenContent.querySelector('.mermaid'); }

function updateFsTransform() {
    const fig = fsFigure();
    if (fig) fig.style.transform = `translate(${fsView.panX}px, ${fsView.panY}px) scale(${fsView.scale})`;
}

function resetFsView() {
    fsView.scale = 1;
    fsView.panX = 0;
    fsView.panY = 0;
    fsView.dragging = false;
}

$('#btn-close-fullscreen').onclick = () => fullscreenDialog.close();

fullscreenDialog.addEventListener('click', (e) => {
    if (e.target === fullscreenDialog) fullscreenDialog.close();
});

fullscreenDialog.addEventListener('close', () => {
    fullscreenContent.innerHTML = '';
    resetFsView();
});

async function viewMermaidFullscreen(source) {
    fullscreenContent.innerHTML = '';
    resetFsView();
    const figure = document.createElement('div');
    figure.className = 'mermaid';
    figure.dataset.source = source;
    figure.textContent = source;
    fullscreenContent.appendChild(figure);
    // Open the dialog BEFORE rendering: mermaid (dagre) needs a laid-out,
    // visible container to measure nodes. Rendering inside a display:none
    // dialog throws "Could not find a suitable point for the given distance"
    // and the fullscreen view stays empty.
    fullscreenDialog.showModal();
    try {
        await mermaid.run({ nodes: [figure] });
    } catch (e) {
        figure.innerHTML = `<div class="mermaid-error">${escapeHtml(e.message || String(e))}</div>`;
    }
}

/* Cursor-anchored wheel zoom: the point under the mouse stays put.
   Transform model: translate(pan) scale(s) about the element center C,
   i.e. screen = C + s·(p−C) + pan. When s grows by factor k,
   pan' = R·(1−k) + pan·k with R = mouse − C. */
fullscreenContent.addEventListener('wheel', (e) => {
    const fig = fsFigure();
    if (!fig) return;
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
    const newScale = Math.min(FS_MAX_SCALE, Math.max(FS_MIN_SCALE, fsView.scale * factor));
    const k = newScale / fsView.scale;
    if (k === 1) return;

    // Layout center of the figure (transform never affects layout; measure clean)
    const prev = fig.style.transform;
    fig.style.transform = 'none';
    const r = fig.getBoundingClientRect();
    fig.style.transform = prev;

    const rx = e.clientX - (r.left + r.width / 2);
    const ry = e.clientY - (r.top + r.height / 2);
    fsView.panX = rx * (1 - k) + fsView.panX * k;
    fsView.panY = ry * (1 - k) + fsView.panY * k;
    fsView.scale = newScale;
    updateFsTransform();
}, { passive: false });

/* Drag-to-pan (map-style), at any zoom level */
fullscreenContent.addEventListener('mousedown', (e) => {
    if (e.button !== 0 || !fsFigure()) return;
    fsView.dragging = true;
    fsView.dragStart = { mx: e.clientX, my: e.clientY, px: fsView.panX, py: fsView.panY };
    fullscreenContent.classList.add('panning');
    e.preventDefault();
});

window.addEventListener('mousemove', (e) => {
    if (!fsView.dragging) return;
    fsView.panX = fsView.dragStart.px + (e.clientX - fsView.dragStart.mx);
    fsView.panY = fsView.dragStart.py + (e.clientY - fsView.dragStart.my);
    updateFsTransform();
});

window.addEventListener('mouseup', () => {
    if (!fsView.dragging) return;
    fsView.dragging = false;
    fullscreenContent.classList.remove('panning');
});

/* Double-click resets zoom + pan */
fullscreenContent.addEventListener('dblclick', () => {
    resetFsView();
    updateFsTransform();
});

/* ---- Diagram export (PNG via canvas / SVG raw) ---- */

async function renderMermaidToString(source) {
    const id = 'mmd-export-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8);
    const { svg } = await mermaid.render(id, source);
    return svg;
}

async function exportMermaid(format, source, btn) {
    const original = btn.textContent;
    btn.textContent = '…';
    btn.disabled = true;
    try {
        const svgText = await renderMermaidToString(source);

        if (format === 'svg') {
            const saved = await ipcRenderer.invoke('save-file', {
                defaultPath: `diagram-${Date.now()}.svg`,
                filters: [{ name: 'SVG', extensions: ['svg'] }],
                data: svgText,
                encoding: 'utf8',
            });
            if (saved) toast(`已保存 SVG：${baseName(saved)}`, 'success');
            return;
        }

        // PNG: rasterize the SVG at 2x
        const blob = new Blob([svgText], { type: 'image/svg+xml;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        try {
            const img = await loadImage(url);
            const scale = 2;
            const canvas = document.createElement('canvas');
            const rect = { w: img.naturalWidth || img.width || 800, h: img.naturalHeight || img.height || 600 };
            canvas.width = rect.w * scale;
            canvas.height = rect.h * scale;
            const ctx = canvas.getContext('2d');
            ctx.fillStyle = document.body.getAttribute('data-theme') === 'dark' ? '#1a1d23' : '#ffffff';
            ctx.fillRect(0, 0, canvas.width, canvas.height);
            ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

            const pngBlob = await new Promise((res) => canvas.toBlob(res, 'image/png'));
            const buf = Buffer.from(await pngBlob.arrayBuffer());
            const saved = await ipcRenderer.invoke('save-file', {
                defaultPath: `diagram-${Date.now()}.png`,
                filters: [{ name: 'PNG', extensions: ['png'] }],
                data: buf.toString('base64'),
                encoding: 'base64',
            });
            if (saved) toast(`已保存 PNG：${baseName(saved)}`, 'success');
        } finally {
            URL.revokeObjectURL(url);
        }
    } catch (err) {
        console.error('Export failed:', err);
        toast(`导出失败：${err.message || err}`, 'error', 4000);
    } finally {
        btn.textContent = original;
        btn.disabled = false;
    }
}

function loadImage(src) {
    return new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = () => reject(new Error('无法加载渲染结果'));
        img.src = src;
    });
}

/* ============================================================
   HTML post-processing: headings, code blocks, links
   ============================================================ */

function slugify(text) {
    return text.trim().toLowerCase()
        .replace(/<[^>]+>/g, '')
        .replace(/[^\w\u4e00-\u9fff\- ]/g, '')
        .replace(/\s+/g, '-') || 'section';
}

function processHeadings(root) {
    const used = new Map();
    root.querySelectorAll('h1, h2, h3, h4, h5, h6').forEach((h) => {
        let id = slugify(h.textContent);
        const n = used.get(id) || 0;
        used.set(id, n + 1);
        if (n > 0) id = `${id}-${n}`;
        h.id = id;

        // Anchor link on h1–h3
        if (/^H[1-3]$/.test(h.tagName)) {
            const a = document.createElement('a');
            a.className = 'header-anchor';
            a.href = `#${id}`;
            a.textContent = '#';
            a.title = '复制链接锚点';
            a.addEventListener('click', (e) => {
                e.preventDefault();
                h.scrollIntoView({ behavior: 'smooth', block: 'start' });
            });
            h.appendChild(a);
        }
    });
}

function processCodeBlocks(root) {
    root.querySelectorAll('pre').forEach((pre) => {
        const code = pre.querySelector('code');
        if (code && hljs && !code.classList.contains('language-mermaid')) {
            // Language from class, or auto-detect
            const cls = (code.className.match(/language-(\S+)/) || [])[1];
            try {
                if (cls && hljs.getLanguage(cls)) {
                    code.innerHTML = hljs.highlight(code.textContent, { language: cls, ignoreIllegals: true }).value;
                } else {
                    hljs.highlightElement(code);
                }
                code.classList.add('hljs-rendered');
            } catch { /* leave as-is */ }
        }

        // Copy button
        const wrapper = document.createElement('div');
        wrapper.className = 'code-block-wrapper';
        pre.replaceWith(wrapper);
        wrapper.appendChild(pre);

        const btn = document.createElement('button');
        btn.className = 'copy-code-btn';
        btn.textContent = '复制';
        btn.addEventListener('click', async () => {
            try {
                await navigator.clipboard.writeText(code ? code.textContent : pre.textContent);
                btn.textContent = '✓ 已复制';
                btn.classList.add('copied');
                setTimeout(() => { btn.textContent = '复制'; btn.classList.remove('copied'); }, 1600);
            } catch {
                toast('复制失败', 'error');
            }
        });
        wrapper.appendChild(btn);
    });
}

function processLinks(root) {
    root.querySelectorAll('a[href]').forEach((a) => {
        const href = a.getAttribute('href') || '';
        if (/^https?:\/\//i.test(href)) {
            a.addEventListener('click', (e) => {
                e.preventDefault();
                ipcRenderer.send('open-external', href);
            });
        }
        // In-page anchors (#id) get smooth scrolling
        if (href.startsWith('#')) {
            a.addEventListener('click', (e) => {
                e.preventDefault();
                const target = root.querySelector(decodeURIComponent(href.slice(1)));
                if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
            });
        }
    });
}

function processImages(root) {
    root.querySelectorAll('img').forEach((img) => {
        img.loading = 'lazy';
        img.addEventListener('click', () => openLightbox(img.src, img.alt || ''));
        img.addEventListener('error', () => { img.style.opacity = '0.4'; img.title = '图片加载失败: ' + img.src; });
    });
}

/* ============================================================
   Table of contents + scrollspy
   ============================================================ */

function buildToc(root) {
    const toc = $('#toc');
    toc.innerHTML = '';
    const headings = root.querySelectorAll('h1, h2, h3, h4, h5, h6');

    if (!headings.length) {
        toc.innerHTML = '<p class="hint">文档没有标题</p>';
        return;
    }

    const ul = document.createElement('ul');
    headings.forEach((h) => {
        const li = document.createElement('li');
        const a = document.createElement('a');
        a.textContent = h.textContent.replace(/#$/, '').trim();
        a.className = `toc-${h.tagName.toLowerCase()}`;
        a.dataset.target = h.id;
        a.title = a.textContent;
        a.addEventListener('click', () => {
            h.scrollIntoView({ behavior: 'smooth', block: 'start' });
            setActiveTocLink(a);
        });
        li.appendChild(a);
        ul.appendChild(li);
    });
    toc.appendChild(ul);
}

let activeTocLink = null;
function setActiveTocLink(a) {
    if (activeTocLink) activeTocLink.classList.remove('toc-active');
    activeTocLink = a;
    if (a) a.classList.add('toc-active');
}

function updateScrollSpy() {
    const viewer = $('#content-viewer');
    const headings = $$('#markdown-body h1, #markdown-body h2, #markdown-body h3, #markdown-body h4, #markdown-body h5, #markdown-body h6');
    if (!headings.length) return;

    const viewerTop = viewer.getBoundingClientRect().top;
    let current = headings[0];
    for (const h of headings) {
        if (h.getBoundingClientRect().top - viewerTop <= 60) current = h;
        else break;
    }
    const links = $$('#toc a');
    const match = links.find((a) => a.dataset.target === current.id);
    setActiveTocLink(match || null);
}

/* ============================================================
   Reading progress, word count, status bar
   ============================================================ */

let rafPending = false;
$('#content-viewer').addEventListener('scroll', () => {
    if (rafPending) return;
    rafPending = true;
    requestAnimationFrame(() => {
        rafPending = false;
        const viewer = $('#content-viewer');
        const max = viewer.scrollHeight - viewer.clientHeight;
        const pct = max > 0 ? Math.round((viewer.scrollTop / max) * 100) : 0;
        $('#progress-bar').style.width = pct + '%';
        $('#status-progress').textContent = pct + '%';
        $('#btn-back-top').hidden = viewer.scrollTop < 400;
        updateScrollSpy();
    });
}, { passive: true });

$('#btn-back-top').onclick = () => $('#content-viewer').scrollTo({ top: 0, behavior: 'smooth' });

function countWords(text) {
    const plain = text.replace(/```[\s\S]*?```/g, ' ').replace(/`[^`]*`/g, ' ');
    const cjk = (plain.match(/[\u4e00-\u9fff\u3400-\u4dbf\uf900-\ufaff\u3040-\u30ff\uac00-\ud7af]/g) || []).length;
    const latin = plain
        .replace(/[\u4e00-\u9fff\u3400-\u4dbf\uf900-\ufaff\u3040-\u30ff\uac00-\ud7af]/g, ' ')
        .split(/\s+/)
        .filter((w) => /[a-zA-Z0-9]/.test(w)).length;
    return { cjk, latin, total: cjk + latin };
}

function updateStatus(filePath) {
    $('#status-file').textContent = filePath ? baseName(filePath) : '未打开文件';
    $('#current-file').textContent = filePath ? filePath : '';
    $('#current-file').title = filePath || '';

    const { cjk, latin } = countWords(state.rawMarkdown);
    const words = cjk + latin;
    $('#status-words').textContent = words ? `字数 ${words.toLocaleString()}（中 ${cjk.toLocaleString()} / 英 ${latin.toLocaleString()}）` : '';

    const minutes = Math.max(words ? 1 : 0, Math.ceil(cjk / 400 + latin / 200));
    $('#status-reading').textContent = words ? `约 ${minutes} 分钟` : '';
}

/* ============================================================
   Recent files
   ============================================================ */

function getRecents() { return LS.get('mpr-recents', []); }

function pushRecent(filePath) {
    let recents = getRecents().filter((p) => p !== filePath);
    recents.unshift(filePath);
    recents = recents.slice(0, 8);
    LS.set('mpr-recents', recents);
    renderRecents();
}

function renderRecents() {
    const list = $('#recent-list');
    list.innerHTML = '';
    const recents = getRecents();
    if (!recents.length) {
        list.innerHTML = '<li class="recent-empty">暂无最近文件</li>';
        return;
    }
    recents.forEach((p) => {
        const li = document.createElement('li');
        const btn = document.createElement('button');
        btn.textContent = baseName(p);
        btn.title = p;
        btn.addEventListener('click', () => loadFile(p));
        li.appendChild(btn);
        list.appendChild(li);
    });
}

/* ============================================================
   File loading
   ============================================================ */

async function openFileDialog() {
    const filePath = await ipcRenderer.invoke('open-file');
    if (filePath) await loadFile(filePath);
}

async function loadFile(filePath) {
    if (typeof filePath !== 'string' || !filePath) {
        toast('无效的文件路径', 'error');
        return;
    }
    try {
        let content;
        try {
            content = await ipcRenderer.invoke('read-file', filePath);
        } catch (err) {
            // IPC validation errors carry a userMessage; fall back to direct read only for harness runs
            if (err && err.userMessage) throw err;
            content = fs.readFileSync(filePath, 'utf8'); // fallback if IPC unavailable
        }
        if (content == null) throw new Error('无法读取文件');

        state.filePath = filePath;
        state.rawMarkdown = content;

        renderMarkdown(content);
        pushRecent(filePath);
        updateStatus(filePath);
        clearSearch();
        $('#content-viewer').scrollTop = 0;
        toast(`已打开：${baseName(filePath)}`, 'success');
    } catch (err) {
        console.error('Failed to load file:', err);
        toast(`打开失败：${err.message || err}`, 'error', 4000);
    }
}

function renderMarkdown(content) {
    const body = $('#markdown-body');
    const html = marked.parse(content);
    body.innerHTML = html;

    processHeadings(body);
    processCodeBlocks(body);
    processLinks(body);
    processImages(body);
    extractMermaidBlocks(body);
    buildToc(body);

    // Mermaid renders asynchronously
    renderMermaidBlocks(body).then(() => {
        // Re-render diagrams when theme changes (handled via MutationObserver below is overkill;
        // theme toggle re-runs this)
    }).catch((e) => console.error('Mermaid render error:', e));

    updateStatus(state.filePath);
}

$('#btn-open').onclick = openFileDialog;
$('#btn-open-welcome').onclick = openFileDialog;

/* ---- Drag & drop ---- */

let dragCounter = 0;
window.addEventListener('dragenter', (e) => {
    e.preventDefault();
    dragCounter++;
    document.body.classList.add('drag-over-window');
    $('#drop-zone')?.classList.add('drag-over');
});
window.addEventListener('dragleave', (e) => {
    e.preventDefault();
    dragCounter = Math.max(0, dragCounter - 1);
    if (!dragCounter) {
        document.body.classList.remove('drag-over-window');
        $('#drop-zone')?.classList.remove('drag-over');
    }
});
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('drop', (e) => {
    e.preventDefault();
    dragCounter = 0;
    document.body.classList.remove('drag-over-window');
    const file = e.dataTransfer.files && e.dataTransfer.files[0];
    if (!file) return;
    const filePath = file.path; // electron exposes .path with nodeIntegration
    if (!filePath) { toast('无法获取文件路径', 'error'); return; }
    if (!/\.(md|markdown|mdown|markdn|txt)$/i.test(filePath)) {
        toast('不支持的文件类型，请拖入 .md / .markdown 文件', 'error');
        return;
    }
    loadFile(filePath);
});

/* ---- Main-process events: open file from CLI / second instance ---- */

ipcRenderer.on('open-file-path', (_e, filePath) => { if (filePath) loadFile(filePath); });

/* ============================================================
   In-document search (Ctrl+F)
   ============================================================ */

const searchbar = $('#search-bar');
const searchInput = $('#search-input');

function openSearch() {
    searchbar.hidden = false;
    searchInput.focus();
    searchInput.select();
    if (searchInput.value.trim()) runSearch(searchInput.value.trim());
}

function closeSearch() {
    searchbar.hidden = true;
    clearSearch();
    searchInput.value = '';
    updateSearchCount();
}

function updateSearchCount() {
    const total = state.searchHits.length;
    $('#search-count').textContent = total
        ? `${state.searchIndex + 1} / ${total}`
        : (searchInput.value ? '无结果' : '');
}

function clearSearch() {
    // Unwrap all marks
    $$('#markdown-body mark.search-hit').forEach((mark) => {
        const parent = mark.parentNode;
        parent.replaceChild(document.createTextNode(mark.textContent), mark);
        parent.normalize();
    });
    state.searchHits = [];
    state.searchIndex = -1;
    updateSearchCount();
}

function runSearch(query) {
    clearSearch();
    if (!query) return;

    const q = query.toLowerCase();
    const walker = document.createTreeWalker($('#markdown-body'), NodeFilter.SHOW_TEXT, {
        acceptNode(node) {
            if (!node.nodeValue.toLowerCase().includes(q)) return NodeFilter.FILTER_REJECT;
            const tag = node.parentElement && node.parentElement.tagName;
            if (tag === 'SCRIPT' || tag === 'STYLE') return NodeFilter.FILTER_REJECT;
            return NodeFilter.FILTER_ACCEPT;
        },
    });

    const textNodes = [];
    while (walker.nextNode()) textNodes.push(walker.currentNode);

    textNodes.forEach((node) => {
        const text = node.nodeValue;
        const lower = text.toLowerCase();
        const frag = document.createDocumentFragment();
        let pos = 0;
        let i;
        while ((i = lower.indexOf(q, pos)) !== -1) {
            if (i > pos) frag.appendChild(document.createTextNode(text.slice(pos, i)));
            const mark = document.createElement('mark');
            mark.className = 'search-hit';
            mark.textContent = text.slice(i, i + query.length);
            frag.appendChild(mark);
            state.searchHits.push(mark);
            pos = i + query.length;
        }
        if (pos < text.length) frag.appendChild(document.createTextNode(text.slice(pos)));
        node.parentNode.replaceChild(frag, node);
    });

    updateSearchCount();
    if (state.searchHits.length) gotoHit(0);
}

function gotoHit(index) {
    if (!state.searchHits.length) return;
    state.searchIndex = ((index % state.searchHits.length) + state.searchHits.length) % state.searchHits.length;
    state.searchHits.forEach((m, i) => m.classList.toggle('active', i === state.searchIndex));
    const hit = state.searchHits[state.searchIndex];
    hit.scrollIntoView({ behavior: 'smooth', block: 'center' });
    updateSearchCount();
}

let searchDebounce = null;
searchInput.addEventListener('input', () => {
    clearTimeout(searchDebounce);
    searchDebounce = setTimeout(() => runSearch(searchInput.value.trim()), 200);
});

searchInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
        e.preventDefault();
        if (!state.searchHits.length) return;
        gotoHit(state.searchIndex + (e.shiftKey ? -1 : 1));
    } else if (e.key === 'Escape') {
        e.preventDefault();
        closeSearch();
    }
});

$('#search-next').onclick = () => gotoHit(state.searchIndex + 1);
$('#search-prev').onclick = () => gotoHit(state.searchIndex - 1);
$('#search-close').onclick = closeSearch;
$('#btn-search').onclick = openSearch;

/* ============================================================
   Image lightbox
   ============================================================ */

const lightbox = $('#lightbox');
const lightboxImg = $('#lightbox-img');
let lbScale = 1;
let lbDragging = false;
let lbStart = { x: 0, y: 0 };
let lbOffset = { x: 0, y: 0 };
let lbPan = { x: 0, y: 0 };

function openLightbox(src, alt) {
    lbScale = 1;
    lbPan = { x: 0, y: 0 };
    lightboxImg.src = src;
    lightboxImg.alt = alt;
    updateLightboxTransform();
    lightbox.hidden = false;
}

function closeLightbox() {
    lightbox.hidden = true;
    lightboxImg.src = '';
}

function updateLightboxTransform() {
    lightboxImg.style.transform = `translate(${lbPan.x}px, ${lbPan.y}px) scale(${lbScale})`;
}

lightbox.addEventListener('click', (e) => {
    if (e.target === lightbox) closeLightbox();
});

lightboxImg.addEventListener('click', (e) => e.stopPropagation());

lightboxImg.addEventListener('wheel', (e) => {
    e.preventDefault();
    const delta = e.deltaY > 0 ? 0.9 : 1.1;
    lbScale = Math.min(8, Math.max(0.2, lbScale * delta));
    updateLightboxTransform();
}, { passive: false });

lightboxImg.addEventListener('dblclick', () => {
    lbScale = 1;
    lbPan = { x: 0, y: 0 };
    updateLightboxTransform();
});

lightboxImg.addEventListener('mousedown', (e) => {
    if (lbScale <= 1) return;
    lbDragging = true;
    lbStart = { x: e.clientX - lbPan.x, y: e.clientY - lbPan.y };
    lightboxImg.style.cursor = 'grabbing';
    e.preventDefault();
});

window.addEventListener('mousemove', (e) => {
    if (!lbDragging) return;
    lbPan = { x: e.clientX - lbStart.x, y: e.clientY - lbStart.y };
    updateLightboxTransform();
});

window.addEventListener('mouseup', () => {
    if (lbDragging) { lbDragging = false; lightboxImg.style.cursor = 'grab'; }
});

/* ============================================================
   HTML export & print
   ============================================================ */

async function exportHtml() {
    if (!state.rawMarkdown) { toast('请先打开一个 Markdown 文件', 'error'); return; }
    try {
        const rendered = $('#markdown-body').innerHTML;
        // Inline the app CSS so the export is self-contained
        let css = '';
        try { css = fs.readFileSync(path.join(__dirname, 'style.css'), 'utf8'); } catch { /* offline fallback */ }
        let hljsCss = '';
        try {
            const themeFile = document.body.getAttribute('data-theme') === 'dark' ? 'github-dark.min.css' : 'github.min.css';
            hljsCss = fs.readFileSync(path.join(__dirname, 'node_modules/highlight.js/styles', themeFile), 'utf8');
        } catch { /* optional */ }

        const doc = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${escapeHtml(baseName(state.filePath) || 'Markdown Export')}</title>
<style>${css}\n${hljsCss}</style>
</head>
<body data-theme="light" style="overflow:visible;background:#fff;">
<main style="padding:24px;"><article class="markdown-body" style="max-width:860px;margin:0 auto;">${rendered}</article></main>
</body>
</html>`;

        const saved = await ipcRenderer.invoke('save-file', {
            defaultPath: (baseName(state.filePath).replace(/\.(md|markdown)$/i, '') || 'export') + '.html',
            filters: [{ name: 'HTML', extensions: ['html'] }],
            data: doc,
            encoding: 'utf8',
        });
        if (saved) toast(`已导出 HTML：${baseName(saved)}`, 'success');
    } catch (err) {
        console.error('HTML export failed:', err);
        toast('导出 HTML 失败', 'error');
    }
}

$('#btn-export-html').onclick = exportHtml;
$('#btn-print').onclick = () => window.print();

/* ============================================================
   Global keyboard shortcuts
   ============================================================ */

window.addEventListener('keydown', (e) => {
    const mod = e.ctrlKey || e.metaKey;
    if (!mod) {
        if (e.key === 'Escape') {
            if (!lightbox.hidden) { closeLightbox(); return; }
            if (!searchbar.hidden) { closeSearch(); return; }
            if (fullscreenDialog.open) { fullscreenDialog.close(); return; }
        }
        return;
    }

    const key = e.key.toLowerCase();
    if (key === 'o') { e.preventDefault(); openFileDialog(); }
    else if (key === 'f') { e.preventDefault(); openSearch(); }
    else if (key === 's') { e.preventDefault(); exportHtml(); }
    else if (key === 'p') { e.preventDefault(); window.print(); }
    else if (key === 'd') { e.preventDefault(); $('#btn-toggle-theme').click(); }
    else if (key === 'b') { e.preventDefault(); document.body.classList.toggle('sidebar-hidden'); }
    else if (key === '=' || key === '+') { e.preventDefault(); applyFontSize(state.fontSize + 1); }
    else if (key === '-') { e.preventDefault(); applyFontSize(state.fontSize - 1); }
    else if (key === '0') { e.preventDefault(); applyFontSize(17); }
});

/* ============================================================
   Startup
   ============================================================ */

initMermaid();
renderRecents();
updateStatus(null);

// Ask main process for a file passed via CLI / second instance
ipcRenderer.invoke('get-startup-file')
    .then((p) => { if (p) loadFile(p); })
    .catch(() => { /* no main-process handlers (e.g. test harness) */ });