// Safe bridge between the browser chrome (UI) and the main process.
const { contextBridge, ipcRenderer } = require('electron');

const on = (ch) => (fn) => ipcRenderer.on(ch, (_e, data) => fn(data));

contextBridge.exposeInMainWorld('fuzzy', {
  layout: (b) => ipcRenderer.send('layout', b),
  overlay: (open) => ipcRenderer.send('overlay', open),
  newTab: (url) => ipcRenderer.send('tab:new', url),
  closeTab: (id) => ipcRenderer.send('tab:close', id),
  activateTab: (id) => ipcRenderer.send('tab:activate', id),
  navigate: (input) => ipcRenderer.send('navigate', input),
  command: (cmd) => ipcRenderer.send('command', cmd),
  chat: (req) => ipcRenderer.send('chat', req),
  agent: (req) => ipcRenderer.send('agent', req),
  stop: (reqId) => ipcRenderer.send('stop', reqId),
  getSettings: () => ipcRenderer.invoke('settings:get'),
  setSettings: (patch) => ipcRenderer.invoke('settings:set', patch),
  listModels: (provider) => ipcRenderer.invoke('models', provider),
  memories: {
    list: () => ipcRenderer.invoke('memories:list'),
    remove: (id) => ipcRenderer.invoke('memories:remove', id),
    clear: () => ipcRenderer.invoke('memories:clear'),
  },
  historySearch: (q) => ipcRenderer.invoke('history:search', q),
  suggest: (q) => ipcRenderer.invoke('omnibox:suggest', q),
  pageSnapshot: () => ipcRenderer.invoke('omnibox:snapshot'),
  historyClear: () => ipcRenderer.invoke('history:clear'),
  checkUpdate: () => ipcRenderer.invoke('update:check'),
  installUpdate: () => ipcRenderer.invoke('update:install'),
  version: () => ipcRenderer.invoke('app:version'),
  pickWallpaper: () => ipcRenderer.invoke('wallpaper:pick'),
  isDefaultBrowser: () => ipcRenderer.invoke('browser:isDefault'),
  makeDefaultBrowser: () => ipcRenderer.invoke('browser:makeDefault'),
  openExternal: (url) => ipcRenderer.send('open-external', url),
  onTabs: on('tabs'),
  onChatDelta: on('chat-delta'),
  onChatDone: on('chat-done'),
  onAgentStep: on('agent-step'),
  onPlatform: on('platform'),
  onEvent: (name, fn) => ipcRenderer.on(name, (_e, d) => fn(d)),
});
