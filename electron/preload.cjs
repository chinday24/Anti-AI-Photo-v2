const { contextBridge, ipcRenderer } = require('electron');

const desktopApi = {
  isElectron: true,
  demoV3: true,
  verifyDemoV3: (key) => ipcRenderer.invoke('demo-v3:verify', key),
  openDemoV3Admin: () => ipcRenderer.invoke('demo-v3:open-admin'),
  platform: process.platform,
  setExportActive: (active) => ipcRenderer.send('desktop:set-export-active', Boolean(active)),
  zoomIn: () => ipcRenderer.invoke('desktop:zoom-step', 0.1),
  zoomOut: () => ipcRenderer.invoke('desktop:zoom-step', -0.1),
  resetZoom: () => ipcRenderer.invoke('desktop:zoom-reset'),
  toggleMaximize: () => ipcRenderer.invoke('desktop:toggle-maximize'),
  toggleFullscreen: () => ipcRenderer.invoke('desktop:toggle-fullscreen'),
  selectLocalFolder: () => ipcRenderer.invoke('desktop:select-local-folder'),
  scanLocalFolder: (rootDir) => ipcRenderer.invoke('desktop:scan-local-folder', rootDir),
  readLocalFile: (rootDir, relativePath) =>
    ipcRenderer.invoke('desktop:read-local-file', { rootDir, relativePath }),
  writeLocalImage: (payload) => ipcRenderer.invoke('desktop:write-local-image', payload),
  openLocalFolder: (rootDir) => ipcRenderer.invoke('desktop:open-local-folder', rootDir),
  getMachineIdentity: () => ipcRenderer.invoke('desktop:get-machine-id'),
  loadSettingsSync: () => ipcRenderer.sendSync('desktop:settings-load-sync'),
  saveSettings: (payload) => ipcRenderer.send('desktop:settings-save', payload),
  saveSettingsSync: (payload) => ipcRenderer.sendSync('desktop:settings-save-sync', payload),
};

contextBridge.exposeInMainWorld('antiAiDesktop', desktopApi);
contextBridge.exposeInMainWorld('anbanDesktop', desktopApi);
