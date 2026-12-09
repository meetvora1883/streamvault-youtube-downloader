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
let win, splash, tray, backend, quitting = false, healthTimer, failures = 0;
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

function createSplashWindow() {
  splash = new BrowserWindow({
    width: 420, height: 260, frame: false, resizable: false, transparent: false,
    backgroundColor: '#070A10', show: true, center: true,
    icon: path.join(__dirname, 'icon.ico'),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true }
  });
  const html = `<!doctype html><html><head><meta charset="utf-8"><style>
    html,body{margin:0;height:100%;background:#070A10;color:#E8EDF5;font-family:system-ui,-apple-system,Segoe UI,sans-serif;display:flex;align-items:center;justify-content:center;user-select:none}
    .box{text-align:center;padding:24px}
    .logo{width:56px;height:56px;margin:0 auto 14px;border-radius:14px;box-shadow:0 8px 28px rgba(61,217,235,.25)}
    h1{margin:0 0 6px;font-size:20px;font-weight:700;letter-spacing:-.02em}
    p{margin:0 0 18px;font-size:12.5px;color:#9AA6BA}
    .bar{width:180px;height:3px;background:#161F30;border-radius:99px;overflow:hidden;margin:0 auto}
    .bar i{display:block;width:45%;height:100%;background:linear-gradient(90deg,#3DD9EB,#8B7CFF);border-radius:99px;animation:m 1.1s ease-in-out infinite}
    @keyframes m{0%{transform:translateX(-110%)}100%{transform:translateX(260%)}}
  </style></head><body><div class="box">
    <svg class="logo" viewBox="0 0 256 256"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#3DD9EB"/><stop offset="1" stop-color="#8B7CFF"/></linearGradient></defs><rect width="256" height="256" rx="58" fill="#070A10"/><rect x="28" y="28" width="200" height="200" rx="44" fill="url(#g)"/><path d="M104 82l76 46-76 46z" fill="#04121A"/></svg>
    <h1>StreamVault</h1>
    <p id="st">Starting local engine…</p>
    <div class="bar"><i></i></div>
  </div><script>window.studioNative&&window.studioNative.onSplashStatus&&window.studioNative.onSplashStatus(function(t){var el=document.getElementById('st');if(el&&t)el.textContent=t;});</script></body></html>`;
  splash.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));
  splash.on('closed', () => { splash = null; });
}

function createWindow() {
  win = new BrowserWindow({
    width: 1440, height: 900, minWidth: 900, minHeight: 600,
    frame: false, backgroundColor: '#070A10', show: false,
    icon: path.join(__dirname, 'icon.ico'),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true }
  });
  win.once('ready-to-show', () => {
    win.show();
    if (splash && !splash.isDestroyed()) splash.destroy();
    splash = null;
  });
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
ipcMain.handle('dialog:saveTheme', async (e, { filename, json } = {}) => {
  const safeName = String(filename || 'theme.studio-theme.json').replace(/[<>:"/\\|?*]+/g, '-');
  const r = await dialog.showSaveDialog(win, {
    title: 'Export StreamVault Theme',
    defaultPath: safeName,
    filters: [{ name: 'StreamVault Theme', extensions: ['studio-theme.json', 'json'] }],
  });
  if (r.canceled || !r.filePath) return { canceled: true };
  fs.writeFileSync(r.filePath, String(json || ''), 'utf8');
  return { canceled: false, filePath: r.filePath };
});
ipcMain.handle('dialog:openTheme', async () => {
  const r = await dialog.showOpenDialog(win, {
    title: 'Import StreamVault Theme',
    properties: ['openFile'],
    filters: [{ name: 'StreamVault Theme', extensions: ['studio-theme.json', 'json'] }],
  });
  if (r.canceled || !r.filePaths || !r.filePaths[0]) return { canceled: true };
  const fp = r.filePaths[0];
  const lower = fp.toLowerCase();
  if (!lower.endsWith('.json') && !lower.endsWith('.studio-theme.json')) {
    throw new Error('Unsupported file extension. Choose a .studio-theme.json or .json file.');
  }
  const st = fs.statSync(fp);
  if (st.size > 2 * 1024 * 1024) {
    throw new Error('Theme file is too large (max 2 MB).');
  }
  return { canceled: false, filename: path.basename(fp), text: fs.readFileSync(fp, 'utf8') };
});
ipcMain.handle('update:info', () => ({
  version: app.getVersion(),
  distribution: process.env.PORTABLE_EXECUTABLE_FILE ? 'portable' : 'nsis',
  exePath: process.env.PORTABLE_EXECUTABLE_FILE || process.execPath,
}));
ipcMain.handle('update:fetchText', async (e, urlStr) => {
  const https = require('https');
  const isTrusted = (raw) => {
    try {
      const u = new URL(String(raw || ''));
      if (u.protocol !== 'https:') return false;
      const h = u.hostname.toLowerCase();
      return h === 'github.com' || h === 'api.github.com' || h.endsWith('.githubusercontent.com');
    } catch { return false; }
  };
  const getText = (targetUrl, hops = 0) => new Promise((resolve, reject) => {
    if (hops > 5) return reject(new Error('Too many redirects'));
    if (!isTrusted(targetUrl)) return reject(new Error('Untrusted host'));
    https.get(targetUrl, { headers: { 'User-Agent': 'StreamVault-Updater' } }, (res) => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
        res.resume();
        return resolve(getText(res.headers.location, hops + 1));
      }
      if (res.statusCode !== 200) { res.resume(); return reject(new Error(`HTTP ${res.statusCode}`)); }
      let data = '';
      res.setEncoding('utf8');
      res.on('data', (c) => { data += c; });
      res.on('end', () => resolve(data));
    }).on('error', reject);
  });
  return getText(urlStr);
});
ipcMain.handle('update:verifyEd25519', (e, { payload, signatureB64, publicKeyB64 } = {}) => {
  try {
    const crypto = require('crypto');
    const rawPub = Buffer.from(String(publicKeyB64 || ''), 'base64');
    const spkiPrefix = Buffer.from('302a300506032b6570032100', 'hex');
    const keyObj = crypto.createPublicKey({ key: Buffer.concat([spkiPrefix, rawPub]), format: 'der', type: 'spki' });
    const sigBuf = Buffer.from(String(signatureB64 || '').replace(/-/g, '+').replace(/_/g, '/'), 'base64');
    return crypto.verify(null, Buffer.from(String(payload || ''), 'utf8'), keyObj, sigBuf);
  } catch {
    return false;
  }
});
ipcMain.handle('update:downloadAndInstall', async (e, { url, filename, expectedSha256, expectedSize } = {}) => {
  const crypto = require('crypto');
  const os = require('os');
  const https = require('https');
  const isTrusted = (raw) => {
    try {
      const u = new URL(String(raw || ''));
      if (u.protocol !== 'https:') return false;
      const h = u.hostname.toLowerCase();
      return h === 'github.com' || h === 'api.github.com' || h.endsWith('.githubusercontent.com');
    } catch { return false; }
  };
  if (!isTrusted(url)) throw new Error('Untrusted update download URL');
  const expected = String(expectedSha256 || '').toLowerCase().trim();
  if (expected.length !== 64) throw new Error('Missing valid SHA-256 checksum');

  const safeName = String(filename || 'StreamVault-Setup.exe').replace(/[^A-Za-z0-9._-]+/g, '-');
  const stageDir = path.join(os.tmpdir(), 'streamvault-update');
  fs.mkdirSync(stageDir, { recursive: true });
  const partPath = path.join(stageDir, safeName + '.part');
  const finalPath = path.join(stageDir, safeName);
  if (fs.existsSync(partPath)) fs.unlinkSync(partPath);
  if (fs.existsSync(finalPath)) fs.unlinkSync(finalPath);

  const downloadUrl = (targetUrl, redirects = 0) => new Promise((resolve, reject) => {
    if (redirects > 5) return reject(new Error('Too many redirects'));
    if (!isTrusted(targetUrl)) return reject(new Error('Redirected to untrusted host'));
    https.get(targetUrl, { headers: { 'User-Agent': 'StreamVault-Updater' } }, (res) => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
        res.resume();
        return resolve(downloadUrl(res.headers.location, redirects + 1));
      }
      if (res.statusCode !== 200) {
        res.resume();
        return reject(new Error(`HTTP ${res.statusCode}`));
      }
      const total = Number(res.headers['content-length'] || expectedSize || 0);
      const hash = crypto.createHash('sha256');
      const out = fs.createWriteStream(partPath);
      let downloaded = 0;
      let lastEmit = 0;
      res.on('data', (chunk) => {
        downloaded += chunk.length;
        hash.update(chunk);
        const now = Date.now();
        if (now - lastEmit >= 200 && win && !win.isDestroyed()) {
          lastEmit = now;
          const percent = total > 0 ? Math.min(99, Math.round((downloaded / total) * 100)) : 0;
          win.webContents.send('update:progress', { status: 'DOWNLOADING', percent, downloaded, total });
        }
      });
      res.pipe(out);
      out.on('finish', () => out.close(() => resolve({ downloaded, sha256: hash.digest('hex') })));
      out.on('error', (err) => reject(err));
    }).on('error', reject);
  });

  try {
    const res = await downloadUrl(url);
    if (expectedSize > 0 && res.downloaded !== expectedSize) {
      throw new Error(`Downloaded EXE size mismatch (${res.downloaded} vs ${expectedSize})`);
    }
    if (win && !win.isDestroyed()) {
      win.webContents.send('update:progress', { status: 'VERIFYING', percent: 100, downloaded: res.downloaded, total: res.downloaded });
    }
    if (res.sha256.toLowerCase() !== expected) {
      throw new Error('SHA-256 verification failed. Corrupt installer deleted.');
    }
    const fd = fs.openSync(partPath, 'r');
    const hdr = Buffer.alloc(2);
    fs.readSync(fd, hdr, 0, 2, 0);
    fs.closeSync(fd);
    if (hdr.toString('ascii') !== 'MZ') {
      throw new Error('Downloaded file is not a valid Windows executable');
    }
    fs.renameSync(partPath, finalPath);

    const portableTarget = process.env.PORTABLE_EXECUTABLE_FILE;
    if (portableTarget && fs.existsSync(portableTarget)) {
      const helperPath = path.join(stageDir, 'apply-portable.ps1');
      const bakPath = portableTarget + '.bak';
      const ps = [
        `$pidToWait = ${process.pid}`,
        `while (Get-Process -Id $pidToWait -ErrorAction SilentlyContinue) { Start-Sleep -Milliseconds 250 }`,
        `$target = '${portableTarget.replace(/'/g, "''")}'`,
        `$bak = '${bakPath.replace(/'/g, "''")}'`,
        `$next = '${finalPath.replace(/'/g, "''")}'`,
        `try {`,
        `  Copy-Item -LiteralPath $target -Destination $bak -Force`,
        `  Copy-Item -LiteralPath $next -Destination $target -Force`,
        `  $p = Start-Process -FilePath $target -PassThru`,
        `  Start-Sleep -Seconds 2`,
        `  if ($p.HasExited) { throw 'New executable exited early' }`,
        `} catch {`,
        `  if (Test-Path -LiteralPath $bak) { Copy-Item -LiteralPath $bak -Destination $target -Force }`,
        `}`,
      ].join('\r\n');
      fs.writeFileSync(helperPath, ps, 'utf8');
      const child = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', helperPath], { detached: true, stdio: 'ignore' });
      child.unref();
    } else {
      const child = spawn(finalPath, [], { detached: true, stdio: 'ignore' });
      child.unref();
    }
    setTimeout(() => app.quit(), 400);
    return { status: 'INSTALLING', path: finalPath };
  } catch (err) {
    try { if (fs.existsSync(partPath)) fs.unlinkSync(partPath); } catch {}
    try { if (fs.existsSync(finalPath)) fs.unlinkSync(finalPath); } catch {}
    throw err;
  }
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
    createSplashWindow();
    createTray();
    PORT = await freePort(PORT);
    URL = `http://127.0.0.1:${PORT}/ui/index.html`;
    if (splash && !splash.isDestroyed()) splash.webContents.send('splash:status', 'Starting local engine…');
    startBackend();
    if (splash && !splash.isDestroyed()) splash.webContents.send('splash:status', 'Connecting studio…');
    if (!(await waitReady())) {
      if (splash && !splash.isDestroyed()) splash.destroy();
      dialog.showErrorBox('StreamVault engine did not start', 'The local download engine failed to start. Run 1_setup_windows.bat and try again.');
      app.quit();
      return;
    }
    createWindow();
    monitor();
    handleProtocolArgs(process.argv);
  });
  app.on('before-quit', () => {
    quitting = true;
    clearInterval(healthTimer);
    if (backend) { backend.removeAllListeners('exit'); backend.kill(); }
  });
}
