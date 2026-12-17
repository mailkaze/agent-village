const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('village', {
  onUpdate: (callback) => ipcRenderer.on('village:update', (_event, data) => callback(data)),
  getPinned: () => ipcRenderer.invoke('village:get-pinned'),
  togglePin: () => ipcRenderer.invoke('village:toggle-pin'),
  close: () => ipcRenderer.send('village:close'),
});
