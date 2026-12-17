// Runs in every tab, but only Fuzzy Atlas's own pages (atlas://settings, history, new tab...) get an API.
// Websites get nothing from here.
const { contextBridge, ipcRenderer } = require('electron');

if (location.protocol === 'atlas:') {
  contextBridge.exposeInMainWorld('atlas', {
    call: (m, ...a) => ipcRenderer.invoke('page', { m, a }),
    on: (fn) => {
      const h = (_e, d) => fn(d);
      ipcRenderer.on('page-event', h);
      return () => ipcRenderer.off('page-event', h);
    },
    platform: process.platform,
  });
}
