const { contextBridge, ipcRenderer } = require('electron');

const desktopApi = {
  isElectron: true,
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
  googleOAuthSignIn: (options) => ipcRenderer.invoke('desktop:google-oauth-sign-in', options),
  googleOAuthRefresh: (options) => ipcRenderer.invoke('desktop:google-oauth-refresh', options),
  googleOAuthSignOut: () => ipcRenderer.invoke('desktop:google-oauth-sign-out'),
};

contextBridge.exposeInMainWorld('antiAiDesktop', desktopApi);
contextBridge.exposeInMainWorld('anbanDesktop', desktopApi);
