/* Smoke test: verifies syntax of main/renderer, local library loading,
   and that marked can parse sample.md the way the app does.
   Run with: npm test */

'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const root = path.join(__dirname, '..');
let passed = 0;
let failed = 0;

function check(name, fn) {
    try {
        fn();
        passed++;
        console.log(`  ✓ ${name}`);
    } catch (err) {
        failed++;
        console.error(`  ✗ ${name}\n    ${err.message}`);
    }
}

console.log('Markdown Pro Reader — smoke tests\n');

// 1. Syntax check of app scripts
check('main.js parses', () => {
    new vm.Script(fs.readFileSync(path.join(root, 'main.js'), 'utf8'), { filename: 'main.js' });
});

check('renderer.js parses', () => {
    new vm.Script(fs.readFileSync(path.join(root, 'renderer.js'), 'utf8'), { filename: 'renderer.js' });
});

// 2. Local libraries referenced by index.html exist and load
check('index.html references local libs (no CDN)', () => {
    const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
    assert.ok(!/https:\/\/cdn\./.test(html), 'CDN references should be removed');
    assert.ok(html.includes('node_modules/marked/lib/marked.umd.js'));
    assert.ok(html.includes('node_modules/mermaid/dist/mermaid.min.js'));
});

check('marked UMD loads and exposes parse', () => {
    const mod = { exports: {} };
    const script = fs.readFileSync(path.join(root, 'node_modules/marked/lib/marked.umd.js'), 'utf8');
    const fn = vm.createScript(script, { filename: 'marked.umd.js' });
    fn.runInNewContext({ module: mod, exports: mod.exports, globalThis: undefined, window: undefined }, { timeout: 5000 });
    const markedLib = mod.exports.marked || mod.exports;
    assert.ok(markedLib && typeof markedLib.parse === 'function', 'marked.parse missing');
});

check('highlight.js loads with languages', () => {
    const hljs = require(path.join(root, 'node_modules/highlight.js'));
    assert.ok(hljs.listLanguages().length > 50, 'too few languages');
    const out = hljs.highlight('const x = 1;', { language: 'javascript' }).value;
    assert.ok(out.includes('hljs-keyword') || out.includes('hljs-built_in'), 'no highlighting applied');
});

// 3. End-to-end: parse sample.md like the app does
check('sample.md parses to expected HTML structure', () => {
    const mod = { exports: {} };
    const script = fs.readFileSync(path.join(root, 'node_modules/marked/lib/marked.umd.js'), 'utf8');
    vm.createScript(script, { filename: 'marked.umd.js' }).runInNewContext(
        { module: mod, exports: mod.exports }, { timeout: 5000 });
    const markedLib = mod.exports.marked || mod.exports;
    markedLib.use({ gfm: true, breaks: false });

    const md = fs.readFileSync(path.join(root, 'sample.md'), 'utf8');
    const html = markedLib.parse(md);
    assert.ok(html.includes('<h1'), 'no h1');
    assert.ok(html.includes('<h2'), 'no h2');
    assert.ok(/language-mermaid/.test(html), 'mermaid code block missing');
    assert.ok(html.includes('<table') || html.includes('<ul'), 'gfm content missing');
});

// 4. package.json sanity
check('package.json is valid and scripts wired', () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
    assert.strictEqual(pkg.main, 'main.js');
    assert.ok(pkg.scripts.test.includes('smoke.test.js'));
    assert.ok(pkg.scripts.start.includes('electron'));
    assert.ok(!pkg.dependencies['@electron/remote'], '@electron/remote should be removed');
});

// 5. EINVAL regression guard: lib/file-utils rejects directories and '.'
check('assertReadableFile rejects directories (EINVAL guard)', () => {
    const { assertReadableFile, isRealFileArg } = require(path.join(root, 'lib/file-utils.js'));
    assert.throws(() => assertReadableFile('.'), /文件夹/, "'.' must be rejected as a folder");
    assert.throws(() => assertReadableFile(root), /文件夹/, 'project dir must be rejected');
    assert.throws(() => assertReadableFile(''), /无效/, 'empty path must be rejected');
    assert.throws(() => assertReadableFile(path.join(root, 'no-such-file.md')), /不存在/, 'missing file must be rejected');
    // real file passes
    const okPath = assertReadableFile(path.join(root, 'sample.md'));
    assert.ok(fs.statSync(okPath).isFile());
});

check('isRealFileArg excludes flags, folders and "."', () => {
    const { isRealFileArg } = require(path.join(root, 'lib/file-utils.js'));
    assert.strictEqual(isRealFileArg('.'), false);
    assert.strictEqual(isRealFileArg(root), false);
    assert.strictEqual(isRealFileArg('--no-sandbox'), false);
    assert.strictEqual(isRealFileArg(undefined), false);
    assert.strictEqual(isRealFileArg(path.join(root, 'sample.md')), true);
});

// 6. Library logic: history & favorites (pure, unit-testable)
check('Library.recordOpen dedupes, bumps openCount, caps at limit', () => {
    const { recordOpen, HISTORY_LIMIT } = require(path.join(root, 'lib/library.js'));
    let h = [];
    h = recordOpen(h, 'C:\\a.md', 1000);
    h = recordOpen(h, 'C:\\b.md', 2000);
    h = recordOpen(h, 'c:\\A.MD', 3000); // case-insensitive dedupe on Windows
    assert.strictEqual(h.length, 2, 'should dedupe case-insensitively');
    assert.strictEqual(h[0].path, 'c:\\A.MD', 'newest first');
    assert.strictEqual(h[0].openCount, 2, 'openCount bumped');
    assert.strictEqual(h[0].firstRead, 1000, 'firstRead preserved');
    for (let i = 0; i < HISTORY_LIMIT + 10; i++) h = recordOpen(h, `C:\\f${i}.md`, 4000 + i);
    assert.strictEqual(h.length, HISTORY_LIMIT, 'history capped');
});

check('Library.removeEntry / toggleFavorite / isFavorite', () => {
    const lib = require(path.join(root, 'lib/library.js'));
    let h = lib.recordOpen([], 'C:\\a.md');
    h = lib.recordOpen(h, 'C:\\b.md');
    h = lib.removeEntry(h, 'c:\\A.md'); // case-insensitive removal
    assert.strictEqual(h.length, 1);
    assert.strictEqual(h[0].path, 'C:\\b.md');

    let favs = [];
    let r = lib.toggleFavorite(favs, 'C:\\a.md');
    assert.deepStrictEqual(r, { list: ['C:\\a.md'], added: true });
    assert.ok(lib.isFavorite(r.list, 'c:\\A.MD'));
    r = lib.toggleFavorite(r.list, 'C:\\a.md');
    assert.deepStrictEqual(r, { list: [], added: false });
    assert.ok(!lib.isFavorite(r.list, 'C:\\a.md'));
});

check('Library.migrateRecents converts legacy string list', () => {
    const { migrateRecents } = require(path.join(root, 'lib/library.js'));
    const out = migrateRecents(['C:\\a.md', '', null, 42, 'C:\\b.md']);
    assert.strictEqual(out.length, 2);
    assert.strictEqual(out[0].path, 'C:\\a.md');
    assert.strictEqual(out[0].openCount, 1);
});

check('Library.formatRelativeTime renders friendly Chinese times', () => {
    const { formatRelativeTime } = require(path.join(root, 'lib/library.js'));
    const now = new Date(2026, 11, 29, 14, 30).getTime();
    assert.strictEqual(formatRelativeTime(now - 10 * 1000, now), '刚刚');
    assert.strictEqual(formatRelativeTime(now - 5 * 60 * 1000, now), '5 分钟前');
    assert.strictEqual(formatRelativeTime(now - 2 * 60 * 60 * 1000, now), '今天 12:30');
    assert.strictEqual(formatRelativeTime(now - 24 * 60 * 60 * 1000, now), '昨天 14:30');
    assert.strictEqual(formatRelativeTime(new Date(2026, 10, 15, 9, 0).getTime(), now), '11月15日');
    assert.strictEqual(formatRelativeTime(new Date(2024, 0, 1, 9, 0).getTime(), now), '2024年1月1日');
    assert.strictEqual(formatRelativeTime(0, now), '');
});

check('Library collections: ensureDefault / create / rename / delete', () => {
    const lib = require(path.join(root, 'lib/library.js'));
    let cols = lib.ensureDefault([]);
    assert.strictEqual(cols.length, 1);
    assert.strictEqual(cols[0].id, lib.DEFAULT_COLLECTION_ID);

    cols = lib.createCollection(cols, '工作');
    assert.strictEqual(cols.length, 2);
    assert.strictEqual(cols[1].name, '工作');
    assert.ok(cols[1].id !== lib.DEFAULT_COLLECTION_ID);

    // duplicate name (any case) rejected
    assert.strictEqual(lib.createCollection(cols, '工作'), null);
    assert.strictEqual(lib.createCollection(cols, '  '), null); // empty rejected

    // rename
    const workId = cols[1].id;
    cols = lib.renameCollection(cols, workId, '项目文档');
    assert.ok(cols.some((c) => c.id === workId && c.name === '项目文档'));
    assert.strictEqual(lib.renameCollection(cols, 'no-such-id', 'x'), null);

    // delete custom collection; default survives
    cols = lib.deleteCollection(cols, workId);
    assert.strictEqual(cols.length, 1);
    assert.strictEqual(cols[0].id, lib.DEFAULT_COLLECTION_ID);
    // deleting default is a no-op
    cols = lib.deleteCollection(cols, lib.DEFAULT_COLLECTION_ID);
    assert.strictEqual(cols.length, 1);
});

check('Library collections: togglePathInCollection / isInCollection / sanitize / migrate', () => {
    const lib = require(path.join(root, 'lib/library.js'));
    let cols = lib.ensureDefault([]);
    cols = lib.createCollection(cols, '收集');
    const cid = cols[1].id;

    // Use forward-slash paths so fixture escaping stays unambiguous across layers
    let r = lib.togglePathInCollection(cols, cid, 'C:/a.md');
    assert.strictEqual(r.added, true);
    assert.ok(lib.isInCollection(r.collections, cid, 'c:/A.MD')); // case-insensitive
    r = lib.togglePathInCollection(r.collections, cid, 'C:/a.md');
    assert.strictEqual(r.added, false);
    assert.ok(!lib.isInCollection(r.collections, cid, 'C:/a.md'));
    // unknown collection id is a safe no-op
    r = lib.togglePathInCollection(r.collections, 'ghost', 'C:/a.md');
    assert.strictEqual(r.added, false);

    // sanitize drops junk, dedupes paths and names
    const dirty = [
        { id: 'x1', name: 'A', paths: ['C:/a.md', 'c:/A.MD', '', null, 5], createdAt: 1 },
        { id: 'x1', name: 'a', paths: [], createdAt: 1 }, // duplicate id+name collapses
        null, 'junk', { name: '' },
    ];
    const clean = lib.sanitizeCollections(dirty);
    assert.strictEqual(clean.length, 2); // 'A' kept, duplicate-name 'a' dropped, {name:''}→'未命名收藏夹' kept
    assert.strictEqual(clean[0].paths.length, 1); // path deduped
    assert.ok(clean.every((c) => typeof c.id === 'string' && typeof c.name === 'string' && Array.isArray(c.paths)));

    // legacy flat favorites → single default collection
    const migrated = lib.migrateFavoritesToCollections(['C:/x.md', 'C:/y.md', '', null]);
    assert.strictEqual(migrated.length, 1);
    assert.strictEqual(migrated[0].id, lib.DEFAULT_COLLECTION_ID);
    assert.strictEqual(migrated[0].paths.length, 2);
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);