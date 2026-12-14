// Electron main process: one window, camera only for our own page,
// and the SmartSpectra bridge for live breathing data.
const fs = require('node:fs');
const path = require('node:path');
const { app, BrowserWindow, ipcMain, session, shell } = require('electron');

const root = path.join(__dirname, '..');
const practiceOnly = process.argv.includes('--practice');
// Developer tuning: save breathing numbers (never video) to ./recordings.
const recordMode = process.argv.includes('--record');

// The API key stays on this computer: an environment variable or a local
// apikey.txt that is never committed (see .gitignore).
function readApiKey() {
  if (process.env.SMARTSPECTRA_API_KEY) return process.env.SMARTSPECTRA_API_KEY.trim();
  try {
    return fs.readFileSync(path.join(root, 'apikey.txt'), 'utf8').trim();
  } catch {
    return '';
  }
}

let bindSmartSpectraIpc = null;
let sdkProblem = '';
if (!practiceOnly) {
  try {
    ({ bindSmartSpectraIpc } = require('@smartspectra/node-sdk/main'));
  } catch (e) {
    sdkProblem = String(e && e.message ? e.message : e);
  }
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1100,
    height: 760,
    minWidth: 760,
    minHeight: 560,
    backgroundColor: '#1d2340',
    title: 'Fogwatch',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(root, 'dist', 'preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  });
  if (bindSmartSpectraIpc) bindSmartSpectraIpc(win);

  // Never navigate away from the game; open real links in the browser.
  win.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith('file://')) {
      e.preventDefault();
      if (url.startsWith('https://')) shell.openExternal(url);
    }
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.loadFile(path.join(root, 'public', 'index.html'));
}

ipcMain.handle('fogwatch:config', () => {
  const apiKey = practiceOnly ? '' : readApiKey();
  return {
    live: !!(bindSmartSpectraIpc && apiKey),
    apiKey,
    record: recordMode,
    reason: practiceOnly
      ? 'Started in practice mode.'
      : sdkProblem
        ? `The SmartSpectra SDK could not load: ${sdkProblem}`
        : apiKey
          ? ''
          : 'No API key found. Put it in apikey.txt next to package.json.',
  };
});

ipcMain.handle('fogwatch:save-trace', (_e, data) => {
  if (!recordMode || !data || typeof data !== 'object') return null;
  const dir = path.join(root, 'recordings');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `breath-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
  const json = JSON.stringify(data);
  if (json.length > 50 * 1024 * 1024) return null;
  fs.writeFileSync(file, json);
  console.log('[fogwatch] recording saved:', file);
  return file;
});

app.whenReady().then(() => {
  // Camera only, and only for our own bundled page.
  session.defaultSession.setPermissionRequestHandler((wc, permission, callback, details) => {
    const url = (details && details.requestingUrl) || (wc && wc.getURL()) || '';
    callback(permission === 'media' && url.startsWith('file://'));
  });
  session.defaultSession.setPermissionCheckHandler((wc, permission, origin) => permission === 'media' && String(origin).startsWith('file://'));
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
