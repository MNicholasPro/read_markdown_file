/* Shared file-path validation (no Electron dependency — unit-testable). */

'use strict';

const fs = require('fs');

/**
 * Validate that `p` is a path to a real, readable file.
 * Throws an Error with a friendly `userMessage` otherwise.
 * This is the guard that prevents EINVAL (-4071) on Windows when a
 * directory (e.g. '.') reaches fs.readFileSync.
 */
function assertReadableFile(p) {
    if (typeof p !== 'string' || !p.trim()) {
        throw friendly('无效的文件路径');
    }
    let st;
    try {
        st = fs.statSync(p.trim(), { throwIfNoEntry: false });
    } catch (e) {
        throw friendly(`无法访问文件：${e.message}`);
    }
    if (!st) {
        throw friendly('文件不存在或已被移动');
    }
    if (st.isDirectory()) {
        throw friendly('这是一个文件夹，请选择 .md 文件打开');
    }
    return p.trim();
}

/** True if the argv entry looks like a real file path (not '.', not a folder, not a flag). */
function isRealFileArg(a) {
    if (typeof a !== 'string' || !a || a.startsWith('-')) return false;
    try {
        const st = fs.statSync(a, { throwIfNoEntry: false });
        return !!(st && st.isFile());
    } catch {
        return false;
    }
}

function friendly(msg) {
    const err = new Error(msg);
    err.userMessage = msg;
    return err;
}

module.exports = { assertReadableFile, isRealFileArg };