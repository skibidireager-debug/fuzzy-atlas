// Bridge for the pop-up layer (suggestions, downloads, prompts, toasts).
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('ov', {
  send: (t, data = {}) => ipcRenderer.send('ov', { ...data, t }),
  on: (fn) => { ipcRenderer.on('overlay', (_e, d) => fn(d)); },
});
