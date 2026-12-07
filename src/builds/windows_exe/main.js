const { app, BrowserWindow, Tray, Menu, dialog, ipcMain, shell, nativeImage } = require('electron');
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const http = require('http');
const net = require('net');
const os = require('os');
const { WindowsNotifier } = require('./notifier');

// Set AppUserModelId so Windows Action Center associates all Toasts with StreamVault
app.setAppUserModelId('com.streamvault.app');
if (!app.isDefaultProtocolClient('streamvault')) {
  app.setAsDefaultProtocolClient('streamvault');
}

// The desktop app talks to its own private engine on this computer only (127.0.0.1). Nothing to configure.
let PORT = 48721, URL = '';
let win, tray, backend, quitting = false, healthTimer, failures = 0;
const notifier = new WindowsNotifier();
const taskPaths = new Map();
let taskbarEnabled = true;

function backendCommand() {
  const res = process.resourcesPath;
  const packed = path.join(res, 'backend', 'streamvault-backend.exe');
  const env = { ...process.env, APP_HOST: '127.0.0.1', APP_PORT: String(PORT), STUDIO_DATA_DIR: path.join(app.getPath('userData'), 'data') };
  const bin = path.join(res, 'bin'); // optional bundled ffmpeg.exe / deno.exe
  if (fs.existsSync(bin)) { env.PATH = bin + path.delimiter + env.PATH; env.FFMPEG_LOCATION = bin; }
  if (app.isPackaged && fs.existsSync(packed)) return { cmd: packed, args: [], env, cwd: path.dirname(packed) };
  const root = path.resolve(__dirname, '..', '..', '..');
  const py = path.join(root, '.venv', 'Scripts', 'python.exe');
  return { cmd: fs.existsSync(py) ? py : 'python', args: ['-m', 'src.backend.main'], env: { ...env, STUDIO_DATA_DIR: undefined }, cwd: root };
}

function startBackend() {
  const b = backendCommand();
  backend = spawn(b.cmd, b.args, { env: b.env, cwd: b.cwd, windowsHide: true });
  backend.stdout.on('data', (d) => process.stdout.write(d));
  backend.stderr.on('data', (d) => process.stderr.write(d));
  backend.on('exit', (code) => {
    backend = null;
    if (!quitting) {
      dialog.showErrorBox('StreamVault engine stopped', `The download engine exited (code ${code}). StreamVault will try to restart it.`);
      setTimeout(startBackend, 1500);
    }
  });
}

function freePort(pref) {
  return new Promise((res) => {
    const s = net.createServer();
    s.once('error', () => {
      const t = net.createServer();
      t.listen(0, '127.0.0.1', () => { const p = t.address().port; t.close(() => res(p)); });
    });
    s.listen(pref, '127.0.0.1', () => s.close(() => res(pref)));
  });
}

function ping() {
  return new Promise((res) => {
    const r = http.get(`http://127.0.0.1:${PORT}/api/health`, (x) => { x.resume(); res(x.statusCode === 200); });
    r.on('error', () => res(false));
    r.setTimeout(2000, () => { r.destroy(); res(false); });
  });
}

async function waitReady(ms = 30000) {
  const t = Date.now();
  while (Date.now() - t < ms) {
    if (await ping()) return true;
    await new Promise((r) => setTimeout(r, 400));
  }
  return false;
}

function monitor() {
  healthTimer = setInterval(async () => {
    if (await ping()) { failures = 0; return; }
    if (++failures >= 3 && backend) { failures = 0; backend.kill(); }
  }, 5000);
}

function handleProtocolArgs(argv) {
  const raw = (argv || []).find((a) => typeof a === 'string' && a.startsWith('streamvault://'));
  if (!raw) return;
  try {
    const u = new global.URL(raw);
    const type = u.hostname;
    const taskId = u.searchParams.get('taskId') || '';
    const fp = taskPaths.get(taskId);
    if (type === 'open' && fp && fs.existsSync(fp)) { shell.openPath(fp); return; }
    if (type === 'folder' && fp && fs.existsSync(fp)) { shell.showItemInFolder(fp); return; }
    if (win) {
      if (type === 'focus' || type === 'logs') { win.show(); win.focus(); }
      win.webContents.send('notif:action', { type, taskId });
    }
  } catch {}
}

function createWindow() {
  win = new BrowserWindow({
    width: 1440, height: 900, minWidth: 900, minHeight: 600,
    frame: false, backgroundColor: '#070A10', show: false,
    icon: path.join(__dirname, 'icon.ico'),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true }
  });
  win.once('ready-to-show', () => win.show());
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:/.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith(`http://127.0.0.1:${PORT}/`)) { e.preventDefault(); } });
  win.on('close', (e) => { if (!quitting) { e.preventDefault(); win.hide(); } });
  win.loadURL(URL);
}

function createTray() {
  const iconPath = path.join(__dirname, 'icon.png');
  tray = new Tray(fs.existsSync(iconPath) ? iconPath : nativeImage.createEmpty());
  tray.setToolTip('StreamVault');
  const dlFolder = path.join(os.homedir(), 'Downloads', 'StreamVault');
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Open StreamVault', click: () => { if (win) { win.show(); win.focus(); } } },
    { type: 'separator' },
    { label: 'Pause All', click: () => win && win.webContents.send('notif:action', { type: 'pause_all' }) },
    { label: 'Resume All', click: () => win && win.webContents.send('notif:action', { type: 'resume_all' }) },
    { label: 'Open Downloads Folder', click: () => shell.openPath(dlFolder) },
    { type: 'separator' },
    { label: 'Quit', click: () => { quitting = true; app.quit(); } }
  ]));
  tray.on('click', () => { if (win) { win.show(); win.focus(); } });
}

ipcMain.handle('win:control', (e, a) => {
  const w = BrowserWindow.fromWebContents(e.sender);
  if (!w) return;
  if (a === 'minimize') w.minimize();
  else if (a === 'maximize') (w.isMaximized() ? w.unmaximize() : w.maximize());
  else if (a === 'close') w.close();
});
ipcMain.handle('dialog:folder', async () => {
  const r = await dialog.showOpenDialog(win, { properties: ['openDirectory', 'createDirectory'] });
  return r.canceled ? null : r.filePaths[0];
});
ipcMain.handle('shell:show', (e, p) => { if (typeof p === 'string' && fs.existsSync(p)) shell.showItemInFolder(p); });
ipcMain.handle('shell:open', (e, p) => { if (typeof p === 'string' && fs.existsSync(p)) shell.openPath(p); });
ipcMain.handle('notify:task', (e, t) => {
  if (t && t.id && t.filepath) taskPaths.set(t.id, t.filepath);
  return notifier.notifyTask(t);
});
ipcMain.handle('notify:alert', (e, payload) => notifier.notifyAlert(payload));
ipcMain.handle('notify:summary', (e, payload) => notifier.notifySummary(payload));
ipcMain.handle('notify:prefs', (e, prefs) => {
  notifier.setPrefs(prefs);
  if (prefs && typeof prefs.taskbarProgress === 'boolean') taskbarEnabled = prefs.taskbarProgress;
  if (!taskbarEnabled && win) win.setProgressBar(-1);
});
ipcMain.handle('taskbar:progress', (e, { percent = -1, mode = 'none', activeCount = 0, speedText = '' } = {}) => {
  if (win) {
    if (!taskbarEnabled || mode === 'none' || percent < 0) win.setProgressBar(-1);
    else if (mode === 'indeterminate') win.setProgressBar(2, { mode: 'indeterminate' });
    else win.setProgressBar(Math.max(0, Math.min(1, percent / 100)), { mode });
  }
  if (tray) {
    tray.setToolTip(activeCount > 0
      ? `StreamVault — ${activeCount} active · ${Math.round(percent)}%${speedText ? ' · ' + speedText : ''}`
      : 'StreamVault');
  }
});

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', (event, argv) => {
    handleProtocolArgs(argv);
    if (win) {
      if (!win.isVisible()) win.show();
      win.focus();
    }
  });
  app.whenReady().then(async () => {
    PORT = await freePort(PORT);
    URL = `http://127.0.0.1:${PORT}/ui/index.html`;
    startBackend();
    if (!(await waitReady())) {
      dialog.showErrorBox('StreamVault engine did not start', 'The local download engine failed to start. Run 1_setup_windows.bat and try again.');
      app.quit();
      return;
    }
    createWindow();
    createTray();
    monitor();
    handleProtocolArgs(process.argv);
  });
  app.on('before-quit', () => {
    quitting = true;
    clearInterval(healthTimer);
    if (backend) { backend.removeAllListeners('exit'); backend.kill(); }
  });
}
