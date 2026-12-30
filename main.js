const { app, BrowserWindow, ipcMain, dialog, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const { assertReadableFile, isRealFileArg } = require('./lib/file-utils');

// Handle creating/removing shortcuts on Windows when installing/uninstalling.
if (require('electron-squirrel-startup')) {
  app.quit();
}

// Single instance: a second launch forwards its file argument to the first instance.
const gotLock = app.requestSingleInstanceLock();
let startupFile = null;

/** Only accept argv entries that are real, existing FILES (never '.', never a folder). */
const isRealFile = isRealFileArg;

if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', (_event, argv) => {
    const file = argv.slice(1).find(isRealFile);
    if (file && win) {
      if (win.isMinimized()) win.restore();
      win.focus();
      win.webContents.send('open-file-path', file);
    }
  });
}

let win = null;

function createWindow() {
  win = new BrowserWindow({
    width: 1200,
    height: 800,
    minWidth: 640,
    minHeight: 420,
    frame: false, // Frameless for a more modern look
    backgroundColor: '#f5f6f8',
    webPreferences: {
      nodeIntegration: true,
      contextIsolation: false,
    },
  });

  win.loadFile('index.html');

  // Open any file passed as a CLI argument on startup ('.' and folders are excluded)
  const cliFile = process.argv.slice(1).find(isRealFile);
  if (cliFile) {
    startupFile = cliFile;
    win.webContents.once('did-finish-load', () => {
      win.webContents.send('open-file-path', cliFile);
    });
  }
}

app.whenReady().then(() => {
  console.log(`[Markdown Reader] main.js started at ${new Date().toISOString()} (pid ${process.pid})`);
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

/* ---------------- IPC ---------------- */

ipcMain.on('window-control', (event, action) => {
  const bw = BrowserWindow.fromWebContents(event.sender);
  if (!bw) return;

  switch (action) {
    case 'minimize':
      bw.minimize();
      break;
    case 'maximize':
      bw.isMaximized() ? bw.unmaximize() : bw.maximize();
      break;
    case 'close':
      bw.close();
      break;
  }
});

ipcMain.handle('open-file', async () => {
  const { canceled, filePaths } = await dialog.showOpenDialog({
    title: '打开 Markdown 文件',
    properties: ['openFile'],
    filters: [
      { name: 'Markdown', extensions: ['md', 'markdown', 'mdown', 'markdn'] },
      { name: 'Text', extensions: ['txt'] },
      { name: 'All Files', extensions: ['*'] },
    ],
  });
  return canceled || !filePaths.length ? null : filePaths[0];
});

ipcMain.handle('read-file', async (_event, filePath) => {
  const safePath = assertReadableFile(filePath); // throws friendly userMessage errors (EINVAL guard)
  try {
    // Strip UTF-8 BOM if present
    let content = fs.readFileSync(safePath, 'utf8');
    if (content.charCodeAt(0) === 0xfeff) content = content.slice(1);
    return content;
  } catch (error) {
    console.error('Failed to read file:', error);
    throw error;
  }
});

// Renderer asked for a file passed via CLI / second instance
ipcMain.handle('get-startup-file', () => {
  const f = startupFile;
  startupFile = null;
  return f;
});

// Save dialog + write (used for HTML export and mermaid PNG/SVG export)
ipcMain.handle('save-file', async (event, { defaultPath, filters, data, encoding }) => {
  const { canceled, filePath } = await dialog.showSaveDialog({
    title: '保存文件',
    defaultPath: defaultPath || undefined,
    filters: filters || [{ name: 'All Files', extensions: ['*'] }],
  });
  if (canceled || !filePath) return null;

  const content = encoding === 'base64' ? Buffer.from(data, 'base64') : data;
  await fs.promises.writeFile(filePath, content);
  shell.beep();
  return filePath;
});

// Open external links in the system browser
ipcMain.on('open-external', (_event, url) => {
  if (/^https?:\/\//i.test(url)) shell.openExternal(url);
});

// Reveal a file in the system file manager (history / favorites context action)
ipcMain.on('show-in-folder', (_event, filePath) => {
  if (isRealFile(filePath)) shell.showItemInFolder(filePath);
});