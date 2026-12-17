// Bridge between the browser interface and the main process (only these messages are allowed).
const { contextBridge, ipcRenderer } = require('electron');

const IN = ['state', 'focus-address', 'focus-find', 'omnibox-pick', 'overlay-closed', 'sidebar-add', 'download-started', 'download-done', 'update-progress'];

contextBridge.exposeInMainWorld('atlas', {
  send: (t, data = {}) => ipcRenderer.send('ui', { ...data, t }),
  invoke: (t, data = {}) => ipcRenderer.invoke('ui-invoke', { ...data, t }),
  on: (channel, fn) => {
    if (!IN.includes(channel)) return () => {};
    const h = (_e, d) => fn(d);
    ipcRenderer.on(channel, h);
    return () => ipcRenderer.off(channel, h);
  },
});
