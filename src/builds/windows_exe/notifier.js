const { Notification, app } = require('electron');
const fs = require('fs');
const path = require('path');
const http = require('http');
const https = require('https');
const { pathToFileURL } = require('url');

class WindowsNotifier {
  constructor() {
    this.cacheDir = path.join(app.getPath('userData'), 'thumb-cache');
    this.prefs = {
      enabled: true,
      soundOnComplete: true,
      privacyMode: false,
      taskbarProgress: true,
    };
    this.notifiedStarted = new Set();
    try { fs.mkdirSync(this.cacheDir, { recursive: true }); } catch {}
  }

  setPrefs(next = {}) {
    this.prefs = { ...this.prefs, ...next };
  }

  escXml(s) {
    return String(s ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&apos;');
  }

  safeName(id) {
    return String(id || 'thumb').replace(/[^a-zA-Z0-9_-]/g, '_');
  }

  cleanupThumbnail(taskId) {
    if (!taskId) return;
    const p = path.join(this.cacheDir, `${this.safeName(taskId)}.jpg`);
    try { if (fs.existsSync(p)) fs.unlinkSync(p); } catch {}
    this.notifiedStarted.delete(taskId);
  }

  downloadThumbnail(taskId, thumbUrl) {
    return new Promise((resolve) => {
      if (!taskId || !thumbUrl || !/^https?:\/\//i.test(thumbUrl)) return resolve(null);
      const dst = path.join(this.cacheDir, `${this.safeName(taskId)}.jpg`);
      if (fs.existsSync(dst)) return resolve(pathToFileURL(dst).href);

      const mod = thumbUrl.startsWith('https') ? https : http;
      const req = mod.get(thumbUrl, { timeout: 4000 }, (res) => {
        if (res.statusCode !== 200) { res.resume(); return resolve(null); }
        const ws = fs.createWriteStream(dst);
        res.pipe(ws);
        ws.on('finish', () => ws.close(() => resolve(pathToFileURL(dst).href)));
        ws.on('error', () => resolve(null));
      });
      req.on('error', () => resolve(null));
      req.on('timeout', () => { req.destroy(); resolve(null); });
    });
  }

  showToastXml(xml) {
    if (!this.prefs.enabled || !Notification.isSupported()) return;
    try {
      const n = new Notification({ toastXml: xml });
      n.show();
    } catch {}
  }

  async notifyTask(t) {
    if (!this.prefs.enabled || !t || !t.id) return;
    const privacy = !!this.prefs.privacyMode;
    const title = privacy ? 'StreamVault Media' : (t.title || t.url || 'StreamVault Download');
    const quality = t.mode === 'audio'
      ? `MP3 ${t.bitrate || '320'}k`
      : (t.height ? `${t.height}p` : 'Max');
    const thumbUri = privacy ? null : await this.downloadThumbnail(t.id, t.thumbnail);
    const heroXml = thumbUri ? `<image placement="hero" src="${this.escXml(thumbUri)}"/>` : '';

    if (t.status === 'DOWNLOADING' && !this.notifiedStarted.has(t.id)) {
      this.notifiedStarted.add(t.id);
      const sizeStr = t.total_h ? ` • ${t.total_h}` : '';
      const xml = `
<toast launch="streamvault://focus?taskId=${this.escXml(t.id)}">
  <visual><binding template="ToastGeneric">
    ${heroXml}
    <text>${this.escXml(title)}</text>
    <text>Downloading [${this.escXml(quality)}]${this.escXml(sizeStr)}</text>
  </binding></visual>
  <audio silent="true"/>
  <actions>
    <action content="Pause" arguments="streamvault://pause?taskId=${this.escXml(t.id)}" activationType="protocol"/>
    <action content="Cancel" arguments="streamvault://cancel?taskId=${this.escXml(t.id)}" activationType="protocol"/>
  </actions>
</toast>`;
      this.showToastXml(xml);
    } else if (t.status === 'COMPLETED') {
      const sizeStr = t.total_h || '';
      const silentXml = this.prefs.soundOnComplete ? '' : '<audio silent="true"/>';
      const xml = `
<toast launch="streamvault://open?taskId=${this.escXml(t.id)}">
  <visual><binding template="ToastGeneric">
    ${heroXml}
    <text>${this.escXml(title)}</text>
    <text>Completed${sizeStr ? ' • ' + this.escXml(sizeStr) : ''} • Downloads\\StreamVault</text>
  </binding></visual>
  ${silentXml}
  <actions>
    <action content="Open Media" arguments="streamvault://open?taskId=${this.escXml(t.id)}" activationType="protocol"/>
    <action content="Show in Folder" arguments="streamvault://folder?taskId=${this.escXml(t.id)}" activationType="protocol"/>
  </actions>
</toast>`;
      this.showToastXml(xml);
      setTimeout(() => this.cleanupThumbnail(t.id), 4000);
    } else if (t.status === 'ERROR') {
      const errMsg = t.error || 'Download failed';
      const xml = `
<toast launch="streamvault://logs?taskId=${this.escXml(t.id)}">
  <visual><binding template="ToastGeneric">
    ${heroXml}
    <text>Failed: ${this.escXml(title)}</text>
    <text>${this.escXml(errMsg)}</text>
  </binding></visual>
  <actions>
    <action content="Retry" arguments="streamvault://retry?taskId=${this.escXml(t.id)}" activationType="protocol"/>
    <action content="Open Logs" arguments="streamvault://logs?taskId=${this.escXml(t.id)}" activationType="protocol"/>
  </actions>
</toast>`;
      this.showToastXml(xml);
      setTimeout(() => this.cleanupThumbnail(t.id), 4000);
    } else if (t.status === 'STOPPED') {
      this.cleanupThumbnail(t.id);
    }
  }

  notifySummary({ count, totalBytesText }) {
    if (!this.prefs.enabled || count < 2) return;
    const xml = `
<toast launch="streamvault://focus">
  <visual><binding template="ToastGeneric">
    <text>StreamVault Queue Complete</text>
    <text>${this.escXml(count)} downloads finished • ${this.escXml(totalBytesText || '')} saved</text>
  </binding></visual>
  ${this.prefs.soundOnComplete ? '' : '<audio silent="true"/>'}
</toast>`;
    this.showToastXml(xml);
  }

  notifyAlert({ title, message }) {
    if (!this.prefs.enabled) return;
    const xml = `
<toast launch="streamvault://focus">
  <visual><binding template="ToastGeneric">
    <text>${this.escXml(title || 'StreamVault Alert')}</text>
    <text>${this.escXml(message || '')}</text>
  </binding></visual>
</toast>`;
    this.showToastXml(xml);
  }
}

module.exports = { WindowsNotifier };
