// Preload (bundled into dist/preload.cjs so it runs in a sandbox):
// the SmartSpectra bridge plus a tiny config call for our page.
require('@smartspectra/node-sdk/preload');
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('fogwatch', {
  config: () => ipcRenderer.invoke('fogwatch:config'),
  saveTrace: (data) => ipcRenderer.invoke('fogwatch:save-trace', data),
});
