const { contextBridge, ipcRenderer } = require('electron');
// Minimal, explicit API surface. The renderer has no Node access.
contextBridge.exposeInMainWorld('studioNative', {
  windowControl: (a) => ipcRenderer.invoke('win:control', a),
  pickFolder: () => ipcRenderer.invoke('dialog:folder'),
  saveThemeFile: (p) => ipcRenderer.invoke('dialog:saveTheme', p),
  openThemeFile: () => ipcRenderer.invoke('dialog:openTheme'),
  verifyEd25519: (p) => ipcRenderer.invoke('update:verifyEd25519', p),
  getUpdateInfo: () => ipcRenderer.invoke('update:info'),
  fetchUpdateText: (url) => ipcRenderer.invoke('update:fetchText', url),
  downloadAndInstallUpdate: (p) => ipcRenderer.invoke('update:downloadAndInstall', p),
  onUpdateProgress: (cb) => {
    const handler = (_, data) => cb(data);
    ipcRenderer.on('update:progress', handler);
    return () => ipcRenderer.removeListener('update:progress', handler);
  },
  showItem: (p) => ipcRenderer.invoke('shell:show', p),
  openPath: (p) => ipcRenderer.invoke('shell:open', p),
  notifyTask: (t) => ipcRenderer.invoke('notify:task', t),
  notifyAlert: (p) => ipcRenderer.invoke('notify:alert', p),
  notifySummary: (p) => ipcRenderer.invoke('notify:summary', p),
  setNotifPrefs: (p) => ipcRenderer.invoke('notify:prefs', p),
  setTaskbarProgress: (p) => ipcRenderer.invoke('taskbar:progress', p),
  onNotificationAction: (cb) => {
    const handler = (_, data) => cb(data);
    ipcRenderer.on('notif:action', handler);
    return () => ipcRenderer.removeListener('notif:action', handler);
  },
  onSplashStatus: (cb) => {
    const handler = (_, text) => cb(text);
    ipcRenderer.on('splash:status', handler);
    return () => ipcRenderer.removeListener('splash:status', handler);
  },
});
