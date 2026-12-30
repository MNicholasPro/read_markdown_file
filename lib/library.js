/* Pure data logic for reading history & favorites (no Electron dependency — unit-testable).
   History entries: { path, lastRead (epoch ms), openCount, firstRead }
   Favorites: array of path strings. */

'use strict';

const HISTORY_LIMIT = 50;

/** Case/whitespace-insensitive key for comparing Windows paths. */
function normalizeKey(p) {
    return String(p == null ? '' : p).trim().toLowerCase();
}

/**
 * Record an open of `filePath` in the history list (newest first).
 * Dedupes by normalized path, bumps openCount, preserves firstRead.
 * Returns a NEW array (never mutates the input).
 */
function recordOpen(history, filePath, now) {
    const list = Array.isArray(history) ? history : [];
    if (typeof filePath !== 'string' || !filePath.trim()) return list.slice(0, HISTORY_LIMIT);
    const t = typeof now === 'number' ? now : Date.now();
    const key = normalizeKey(filePath);
    const prev = list.find((h) => h && normalizeKey(h.path) === key);
    const entry = {
        path: filePath.trim(),
        lastRead: t,
        openCount: (prev && Number(prev.openCount)) ? Number(prev.openCount) + 1 : 1,
        firstRead: prev && prev.firstRead ? prev.firstRead : t,
    };
    return [entry, ...list.filter((h) => h && normalizeKey(h.path) !== key)].slice(0, HISTORY_LIMIT);
}

/** Remove a path from the history list (case-insensitive). Returns a new array. */
function removeEntry(history, filePath) {
    const key = normalizeKey(filePath);
    return (Array.isArray(history) ? history : []).filter((h) => h && normalizeKey(h.path) !== key);
}

/** Toggle a path in the favorites list. Returns { list, added }. Never mutates input. */
function toggleFavorite(favorites, filePath) {
    const list = (Array.isArray(favorites) ? favorites : []).filter((p) => typeof p === 'string' && p.trim());
    const key = normalizeKey(filePath);
    const idx = list.findIndex((p) => normalizeKey(p) === key);
    if (idx >= 0) return { list: list.filter((_, i) => i !== idx), added: false };
    return { list: [String(filePath).trim(), ...list], added: true };
}

/** True if `filePath` is in the favorites list (case-insensitive). */
function isFavorite(favorites, filePath) {
    const key = normalizeKey(filePath);
    return (Array.isArray(favorites) ? favorites : []).some((p) => typeof p === 'string' && normalizeKey(p) === key);
}

/** Convert a legacy string-array recent-files list to the history entry format. */
function migrateRecents(legacy) {
    if (!Array.isArray(legacy)) return [];
    return legacy
        .filter((p) => typeof p === 'string' && p.trim())
        .map((p) => ({ path: p.trim(), lastRead: 0, openCount: 1, firstRead: 0 }))
        .slice(0, HISTORY_LIMIT);
}

const pad2 = (n) => String(n).padStart(2, '0');

/* ============================================================
   Custom collections (user-defined favorite groups)
   Model: collections = [{ id, name, paths: string[], createdAt }]
   All functions are pure: they return NEW arrays, never mutate input.
   ============================================================ */

const DEFAULT_COLLECTION_ID = 'default';

function newCollectionId() {
    return 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

/** Case-insensitive dedupe preserving the first-seen original string. */
function dedupePaths(paths) {
    const seen = new Set();
    const out = [];
    for (const p of paths) {
        const k = normalizeKey(p);
        if (!k || seen.has(k)) continue;
        seen.add(k);
        out.push(p.trim());
    }
    return out;
}

/** Validate/normalize a raw collections value from storage. Drops junk, dedupes names and paths. */
function sanitizeCollections(raw) {
    if (!Array.isArray(raw)) return [];
    const seenNames = new Set();
    const out = [];
    for (const c of raw) {
        if (!c || typeof c !== 'object') continue;
        const id = typeof c.id === 'string' && c.id.trim() ? c.id.trim() : newCollectionId();
        const name = typeof c.name === 'string' && c.name.trim() ? c.name.trim() : '未命名收藏夹';
        const paths = Array.isArray(c.paths)
            ? c.paths.filter((p) => typeof p === 'string' && p.trim()).map((p) => p.trim())
            : [];
        const nameKey = name.toLowerCase();
        if (seenNames.has(nameKey)) continue; // duplicate collection names collapse
        seenNames.add(nameKey);
        out.push({
            id,
            name,
            paths: dedupePaths(paths),
            createdAt: typeof c.createdAt === 'number' ? c.createdAt : 0,
        });
    }
    return out;
}

/** Guarantee a default collection exists (first position). */
function ensureDefault(collections) {
    const list = sanitizeCollections(collections);
    if (list.some((c) => c.id === DEFAULT_COLLECTION_ID)) return list;
    return [{ id: DEFAULT_COLLECTION_ID, name: '默认收藏夹', paths: [], createdAt: 0 }, ...list];
}

/** Add a new empty collection. Returns null when the name is empty or already taken (case-insensitive). */
function createCollection(collections, name) {
    const list = ensureDefault(collections);
    const trimmed = typeof name === 'string' ? name.trim() : '';
    if (!trimmed) return null;
    if (list.some((c) => c.name.toLowerCase() === trimmed.toLowerCase())) return null;
    return [...list, { id: newCollectionId(), name: trimmed, paths: [], createdAt: Date.now() }];
}

/** Rename a collection by id. Returns null when the name is empty, taken, or the id is unknown. */
function renameCollection(collections, id, name) {
    const list = ensureDefault(collections);
    const trimmed = typeof name === 'string' ? name.trim() : '';
    if (!trimmed) return null;
    const idx = list.findIndex((c) => c.id === id);
    if (idx < 0) return null;
    if (list.some((c, i) => i !== idx && c.name.toLowerCase() === trimmed.toLowerCase())) return null;
    const next = list.slice();
    next[idx] = { ...next[idx], name: trimmed };
    return next;
}

/** Delete a collection by id. The default collection cannot be deleted (returned unchanged). */
function deleteCollection(collections, id) {
    const list = ensureDefault(collections);
    if (id === DEFAULT_COLLECTION_ID) return list;
    return list.filter((c) => c.id !== id);
}

/** Toggle a file path in/out of one collection. Returns { collections, added }. */
function togglePathInCollection(collections, id, filePath) {
    const list = ensureDefault(collections);
    const key = normalizeKey(filePath);
    const idx = list.findIndex((c) => c.id === id);
    if (!key || idx < 0) return { collections: list, added: false };
    const paths = list[idx].paths;
    const has = paths.some((p) => normalizeKey(p) === key);
    const next = list.slice();
    next[idx] = has
        ? { ...next[idx], paths: paths.filter((p) => normalizeKey(p) !== key) }
        : { ...next[idx], paths: [...paths, String(filePath).trim()] };
    return { collections: next, added: !has };
}

/** True when filePath is a member of the collection with the given id. */
function isInCollection(collections, id, filePath) {
    const key = normalizeKey(filePath);
    const col = (Array.isArray(collections) ? collections : []).find((c) => c && c.id === id);
    return !!(col && Array.isArray(col.paths) && col.paths.some((p) => normalizeKey(p) === key));
}

/** Convert the legacy flat favorites string array into a single default collection. */
function migrateFavoritesToCollections(flatFavorites) {
    const paths = Array.isArray(flatFavorites)
        ? flatFavorites.filter((p) => typeof p === 'string' && p.trim())
        : [];
    return [{ id: DEFAULT_COLLECTION_ID, name: '默认收藏夹', paths: dedupePaths(paths), createdAt: 0 }];
}

/**
 * Human-friendly relative time in Chinese:
 * 刚刚 / N 分钟前 / 今天 HH:MM / 昨天 HH:MM / M月D日 / YYYY年M月D日.
 * Returns '' for missing/zero timestamps.
 */
function formatRelativeTime(ts, now) {
    if (typeof ts !== 'number' || !isFinite(ts) || ts <= 0) return '';
    const t = typeof now === 'number' ? now : Date.now();
    const diff = t - ts;
    if (diff < 60 * 1000) return '刚刚';
    if (diff < 60 * 60 * 1000) return `${Math.floor(diff / 60000)} 分钟前`;

    const d = new Date(ts);
    const n = new Date(t);
    const hm = `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
    if (d.toDateString() === n.toDateString()) return `今天 ${hm}`;

    const yesterday = new Date(t - 24 * 60 * 60 * 1000);
    if (d.toDateString() === yesterday.toDateString()) return `昨天 ${hm}`;

    if (d.getFullYear() === n.getFullYear()) return `${d.getMonth() + 1}月${d.getDate()}日`;
    return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日`;
}

module.exports = {
    HISTORY_LIMIT,
    normalizeKey,
    recordOpen,
    removeEntry,
    toggleFavorite,
    isFavorite,
    migrateRecents,
    formatRelativeTime,
    // Custom collections (user-defined favorite groups)
    DEFAULT_COLLECTION_ID,
    newCollectionId,
    sanitizeCollections,
    ensureDefault,
    createCollection,
    renameCollection,
    deleteCollection,
    togglePathInCollection,
    isInCollection,
    migrateFavoritesToCollections,
};
