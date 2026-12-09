/* Central cross-platform UpdateManager for StreamVault (Android APK, Windows NSIS/Portable EXE, Browser). */
(function (S) {
  const STATES = {
    IDLE: 'IDLE',
    CHECKING: 'CHECKING',
    CURRENT: 'CURRENT',
    UPDATE_AVAILABLE: 'UPDATE_AVAILABLE',
    DOWNLOAD_QUEUED: 'DOWNLOAD_QUEUED',
    DOWNLOADING: 'DOWNLOADING',
    PAUSED: 'PAUSED',
    VERIFYING: 'VERIFYING',
    VERIFIED: 'VERIFIED',
    INSTALL_READY: 'INSTALL_READY',
    INSTALLING: 'INSTALLING',
    WAITING_FOR_USER: 'WAITING_FOR_USER',
    COMPLETED: 'COMPLETED',
    FAILED: 'FAILED',
    CANCELLED: 'CANCELLED',
    ROLLBACK_REQUIRED: 'ROLLBACK_REQUIRED',
  };

  const DEFAULT_CFG = {
    owner: 'meetvora1883',
    repo: 'streamvault-youtube-downloader',
    channel: 'stable', // 'stable' | 'beta'
    autoCheck: true,
    checkIntervalHours: 24,
  };

  const PUBLIC_KEYS = {
    'streamvault-release-key-1': '4QJU/MZ77Yo1Y1jtO07zRGznld6xZEAfn0GRC3tSOtI=',
  };

  const TRUSTED_HOSTS = new Set([
    'github.com',
    'api.github.com',
    'objects.githubusercontent.com',
    'release-assets.githubusercontent.com',
    'raw.githubusercontent.com',
    'codeload.github.com',
  ]);

  const CFG_KEY = 'sv_update_cfg';
  const STATE_KEY = 'sv_update_state';
  const CACHE_KEY = 'sv_update_cache';
  const SKIP_KEY = 'sv_update_skipped_version';
  const REMIND_KEY = 'sv_update_remind_until';
  const DIAG_KEY = 'sv_update_diag';
  const LOCK_KEY = 'sv_update_lock';

  let checkInFlight = null;
  let downloadInFlight = null;

  /* ---------- SemVer 2.0.0 ---------- */
  function parseSemver(raw) {
    const clean = String(raw || '').trim().replace(/^v/i, '');
    const m = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+([0-9A-Za-z.-]+))?$/.exec(clean);
    if (!m) return null;
    return {
      raw: clean,
      major: +m[1],
      minor: +m[2],
      patch: +m[3],
      pre: m[4] ? m[4].split('.').map((p) => (/^\d+$/.test(p) ? +p : p)) : [],
      build: m[5] || '',
    };
  }

  function compareSemver(a, b) {
    const pa = parseSemver(a);
    const pb = parseSemver(b);
    if (!pa || !pb) return String(a || '').localeCompare(String(b || ''));
    for (const k of ['major', 'minor', 'patch']) {
      if (pa[k] !== pb[k]) return pa[k] > pb[k] ? 1 : -1;
    }
    if (!pa.pre.length && !pb.pre.length) return 0;
    if (!pa.pre.length) return 1;
    if (!pb.pre.length) return -1;
    const len = Math.max(pa.pre.length, pb.pre.length);
    for (let i = 0; i < len; i++) {
      if (i >= pa.pre.length) return -1;
      if (i >= pb.pre.length) return 1;
      const x = pa.pre[i], y = pb.pre[i];
      if (x === y) continue;
      if (typeof x === 'number' && typeof y === 'number') return x > y ? 1 : -1;
      if (typeof x === 'number') return -1;
      if (typeof y === 'number') return 1;
      return x > y ? 1 : -1;
    }
    return 0;
  }

  /* ---------- Host & Path Security ---------- */
  function isTrustedGitHubUrl(rawUrl) {
    try {
      const u = new URL(String(rawUrl || ''));
      if (u.protocol !== 'https:') return false;
      const host = u.hostname.toLowerCase();
      if (TRUSTED_HOSTS.has(host)) return true;
      return host.endsWith('.githubusercontent.com');
    } catch {
      return false;
    }
  }

  function sanitizeFilename(name) {
    return String(name || 'update.bin').replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^\.+/, '');
  }

  /* ---------- Canonical JSON & Ed25519 Verification ---------- */
  function canonicalize(val) {
    if (val === null || typeof val !== 'object') return JSON.stringify(val);
    if (Array.isArray(val)) return '[' + val.map(canonicalize).join(',') + ']';
    const keys = Object.keys(val).sort();
    return '{' + keys.map((k) => JSON.stringify(k) + ':' + canonicalize(val[k])).join(',') + '}';
  }

  function canonicalManifestBytes(manifest) {
    const copy = { ...manifest };
    delete copy.signature;
    return canonicalize(copy);
  }

  function b64ToBytes(b64) {
    const norm = String(b64 || '').replace(/-/g, '+').replace(/_/g, '/');
    const pad = norm + '='.repeat((4 - (norm.length % 4)) % 4);
    const bin = atob(pad);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  async function verifyManifestSignature(manifest) {
    if (!manifest || typeof manifest !== 'object') return { ok: false, reason: 'EMPTY_MANIFEST' };
    if (manifest.schema_version !== 1) return { ok: false, reason: 'UNSUPPORTED_SCHEMA' };
    const sig = manifest.signature;
    if (!sig || sig.algorithm !== 'Ed25519' || !sig.public_key_id || !sig.value) {
      return { ok: false, reason: 'UNSIGNED_MANIFEST' };
    }
    const pubB64 = PUBLIC_KEYS[sig.public_key_id];
    if (!pubB64) return { ok: false, reason: 'UNKNOWN_PUBLIC_KEY' };
    const payloadStr = canonicalManifestBytes(manifest);

    // 1. Native Electron verifier (Node crypto)
    if (S.env && S.env.electron && window.studioNative?.verifyEd25519) {
      const ok = await window.studioNative.verifyEd25519({ payload: payloadStr, signatureB64: sig.value, publicKeyB64: pubB64 });
      return { ok: !!ok, reason: ok ? 'VERIFIED' : 'INVALID_SIGNATURE' };
    }
    // 2. Native Android verifier (Java / Ed25519 or WebCrypto)
    const se = window.Capacitor?.Plugins?.StudioEngine;
    if (S.native && S.native.active && se && se.verifyEd25519) {
      try {
        const r = await se.verifyEd25519({ payload: payloadStr, signatureB64: sig.value, publicKeyB64: pubB64 });
        if (r && r.supported) return { ok: !!r.valid, reason: r.valid ? 'VERIFIED' : 'INVALID_SIGNATURE' };
      } catch {}
    }
    // 3. WebCrypto Ed25519 (Chromium 113+ / Android WebView 113+ / Node 20+)
    if (typeof crypto !== 'undefined' && crypto.subtle) {
      try {
        const key = await crypto.subtle.importKey('raw', b64ToBytes(pubB64), { name: 'Ed25519' }, false, ['verify']);
        const ok = await crypto.subtle.verify(
          'Ed25519',
          key,
          b64ToBytes(sig.value),
          new TextEncoder().encode(payloadStr)
        );
        return { ok: !!ok, reason: ok ? 'VERIFIED' : 'INVALID_SIGNATURE' };
      } catch (e) {
        return { ok: false, reason: 'SIG_VERIFY_ERROR:' + (e && e.message ? e.message : e) };
      }
    }
    return { ok: false, reason: 'NO_ED25519_VERIFIER' };
  }

  /* ---------- Persistent State & Diagnostics ---------- */
  function getCfg() {
    return { ...DEFAULT_CFG, ...(S.store ? S.store.get(CFG_KEY, {}) : {}) };
  }
  function saveCfg(patch) {
    const next = { ...getCfg(), ...patch };
    if (S.store) S.store.set(CFG_KEY, next);
    return next;
  }
  function getState() {
    return S.store ? S.store.get(STATE_KEY, { status: STATES.IDLE }) : { status: STATES.IDLE };
  }
  function setState(patch) {
    const next = { ...getState(), ...patch, updatedAt: Date.now() };
    if (S.store) S.store.set(STATE_KEY, next);
    document.dispatchEvent(new CustomEvent('sv-update-state', { detail: next }));
    return next;
  }
  function getDiag() {
    return S.store ? S.store.get(DIAG_KEY, {}) : {};
  }
  function setDiag(patch) {
    const next = { ...getDiag(), ...patch, updatedAt: Date.now() };
    if (S.store) S.store.set(DIAG_KEY, next);
    return next;
  }

  function detectPlatform(cfg = {}) {
    if (cfg.native || (S.native && S.native.active)) return { platform: 'android', arch: 'arm64' };
    if (S.env && S.env.electron) return { platform: 'windows', arch: 'x64' };
    return { platform: 'browser', arch: 'web' };
  }

  async function getInstalledInfo(cfg = {}) {
    const p = detectPlatform(cfg);
    let version = cfg.version || '3.15.0';
    let buildCode = 31500;
    let packageId = 'com.streamvault.app';
    let distribution = p.platform === 'windows' ? 'nsis' : p.platform;
    if (p.platform === 'android') {
      const se = window.Capacitor?.Plugins?.StudioEngine;
      if (se && se.getAppUpdateInfo) {
        try {
          const info = await se.getAppUpdateInfo();
          if (info.versionName) version = info.versionName;
          if (info.versionCode) buildCode = info.versionCode;
          if (info.packageId) packageId = info.packageId;
        } catch {}
      }
    } else if (p.platform === 'windows' && window.studioNative?.getUpdateInfo) {
      try {
        const info = await window.studioNative.getUpdateInfo();
        if (info.version) version = info.version;
        if (info.distribution) distribution = info.distribution;
      } catch {}
    }
    return { ...p, version, buildCode, packageId, distribution };
  }

  function selectEligibleRelease(releases, channel) {
    const list = (Array.isArray(releases) ? releases : [releases]).filter(Boolean);
    const eligible = list.filter((r) => {
      if (r.draft) return false;
      if (channel !== 'beta' && r.prerelease) return false;
      return !!parseSemver(r.tag_name || r.name);
    });
    eligible.sort((a, b) => compareSemver(b.tag_name || b.name, a.tag_name || a.name));
    return eligible[0] || null;
  }

  /* ---------- Core Update Check ---------- */
  async function checkForUpdates({ manual = false, appConfig = {} } = {}) {
    if (checkInFlight) return checkInFlight;
    checkInFlight = (async () => {
      const cfg = getCfg();
      const installed = await getInstalledInfo(appConfig);
      const cache = S.store ? S.store.get(CACHE_KEY, null) : null;
      const now = Date.now();

      if (!manual && cache && cache.checkedAt && (now - cache.checkedAt) < (cfg.checkIntervalHours || 24) * 3600 * 1000) {
        setDiag({ installedVersion: installed.version, channel: cfg.channel, repo: `${cfg.owner}/${cfg.repo}`, lastCheckAt: cache.checkedAt, httpStatus: 304, cached: true });
        return cache.result;
      }

      setState({ status: STATES.CHECKING, error: null, errorCode: null });
      const baseApi = `https://api.github.com/repos/${encodeURIComponent(cfg.owner)}/${encodeURIComponent(cfg.repo)}`;
      const url = cfg.channel === 'beta' ? `${baseApi}/releases?per_page=15` : `${baseApi}/releases/latest`;
      const headers = { Accept: 'application/vnd.github+json' };
      if (cache && cache.etag && cache.url === url) headers['If-None-Match'] = cache.etag;

      let resp;
      try {
        resp = await fetch(url, { headers });
      } catch (e) {
        const msg = 'Unable to check for updates. Your installed version has not been changed.';
        setDiag({ installedVersion: installed.version, channel: cfg.channel, repo: `${cfg.owner}/${cfg.repo}`, lastCheckAt: now, httpStatus: 0, errorCode: 'NETWORK_UNAVAILABLE' });
        setState({ status: STATES.FAILED, error: msg, errorCode: 'NETWORK_UNAVAILABLE' });
        return { status: STATES.FAILED, message: msg, errorCode: 'NETWORK_UNAVAILABLE' };
      }

      if (resp.status === 304 && cache && cache.result) {
        setDiag({ installedVersion: installed.version, channel: cfg.channel, repo: `${cfg.owner}/${cfg.repo}`, lastCheckAt: now, httpStatus: 304, cached: true });
        setState({ status: cache.result.status });
        return cache.result;
      }

      if (resp.status === 403 || resp.status === 429) {
        const retryAfter = resp.headers.get('Retry-After') || '60';
        const msg = `GitHub rate limit reached. Try again after ${retryAfter}s.`;
        setDiag({ installedVersion: installed.version, channel: cfg.channel, repo: `${cfg.owner}/${cfg.repo}`, lastCheckAt: now, httpStatus: resp.status, errorCode: 'RATE_LIMITED' });
        setState({ status: STATES.FAILED, error: msg, errorCode: 'RATE_LIMITED' });
        return { status: STATES.FAILED, message: msg, errorCode: 'RATE_LIMITED' };
      }

      if (!resp.ok) {
        const msg = 'Unable to check for updates. Your installed version has not been changed.';
        setDiag({ installedVersion: installed.version, channel: cfg.channel, repo: `${cfg.owner}/${cfg.repo}`, lastCheckAt: now, httpStatus: resp.status, errorCode: 'HTTP_' + resp.status });
        setState({ status: STATES.FAILED, error: msg, errorCode: 'HTTP_' + resp.status });
        return { status: STATES.FAILED, message: msg, errorCode: 'HTTP_' + resp.status };
      }

      const etag = resp.headers.get('ETag') || '';
      const rawJson = await resp.json();
      const release = selectEligibleRelease(rawJson, cfg.channel);
      if (!release) {
        const msg = 'An update is not currently available for this device.';
        setState({ status: STATES.CURRENT, availableVersion: installed.version });
        setDiag({ installedVersion: installed.version, latestVersion: installed.version, channel: cfg.channel, repo: `${cfg.owner}/${cfg.repo}`, lastCheckAt: now, lastSuccessAt: now, httpStatus: resp.status, errorCode: 'NO_ELIGIBLE_RELEASE' });
        return { status: STATES.CURRENT, message: msg };
      }

      const assets = Array.isArray(release.assets) ? release.assets : [];
      const manifestAsset = assets.find((a) => a && a.name === 'release-manifest.json');
      let manifest = null;
      let sigRes = { ok: false, reason: 'MISSING_MANIFEST' };

      if (manifestAsset && isTrustedGitHubUrl(manifestAsset.browser_download_url)) {
        try {
          const se = window.Capacitor?.Plugins?.StudioEngine;
          if (S.native && S.native.active && se && se.fetchUrlText) {
            const r = await se.fetchUrlText({ url: manifestAsset.browser_download_url });
            if (r && r.text) manifest = JSON.parse(r.text);
          } else if (S.env && S.env.electron && window.studioNative?.fetchUpdateText) {
            const txt = await window.studioNative.fetchUpdateText(manifestAsset.browser_download_url);
            if (txt) manifest = JSON.parse(txt);
          } else {
            const mr = await fetch(manifestAsset.browser_download_url);
            if (mr.ok) manifest = await mr.json();
          }
          if (manifest) sigRes = await verifyManifestSignature(manifest);
        } catch {
          sigRes = { ok: false, reason: 'MANIFEST_FETCH_FAILED' };
        }
      }

      if (!manifest || !sigRes.ok) {
        const msg = 'Update verification failed. The update was not installed.';
        setDiag({
          installedVersion: installed.version,
          latestVersion: String(release.tag_name || '').replace(/^v/i, ''),
          channel: cfg.channel,
          repo: `${cfg.owner}/${cfg.repo}`,
          lastCheckAt: now,
          httpStatus: resp.status,
          signatureResult: sigRes.reason,
          errorCode: sigRes.reason,
        });
        setState({ status: STATES.FAILED, error: msg, errorCode: sigRes.reason });
        return { status: STATES.FAILED, message: msg, errorCode: sigRes.reason };
      }

      const relVersion = String(manifest.release_version || release.tag_name || '').replace(/^v/i, '');
      const cmp = compareSemver(relVersion, installed.version);
      if (cmp <= 0) {
        const result = { status: STATES.CURRENT, message: "You're using the latest version of StreamVault.", version: installed.version };
        setState({ status: STATES.CURRENT, availableVersion: installed.version });
        setDiag({ installedVersion: installed.version, latestVersion: relVersion, channel: cfg.channel, repo: `${cfg.owner}/${cfg.repo}`, lastCheckAt: now, lastSuccessAt: now, httpStatus: resp.status, signatureResult: 'VERIFIED', errorCode: 'UP_TO_DATE' });
        if (S.store) S.store.set(CACHE_KEY, { url, etag, checkedAt: now, result });
        return result;
      }

      if (manifest.minimum_supported_version && compareSemver(installed.version, manifest.minimum_supported_version) < 0) {
        const msg = `Direct update requires at least v${manifest.minimum_supported_version}. Please reinstall manually from GitHub Releases.`;
        setState({ status: STATES.FAILED, error: msg, errorCode: 'BELOW_MIN_SUPPORTED_VERSION' });
        return { status: STATES.FAILED, message: msg, errorCode: 'BELOW_MIN_SUPPORTED_VERSION' };
      }

      const platInfo = manifest.platforms && manifest.platforms[installed.platform];
      if (!platInfo || !platInfo.url || !platInfo.sha256 || !isTrustedGitHubUrl(platInfo.url)) {
        const msg = 'An update is not currently available for this device.';
        setState({ status: STATES.CURRENT, availableVersion: installed.version });
        setDiag({ installedVersion: installed.version, latestVersion: relVersion, channel: cfg.channel, repo: `${cfg.owner}/${cfg.repo}`, lastCheckAt: now, httpStatus: resp.status, signatureResult: 'VERIFIED', compatibility: 'NO_COMPATIBLE_ASSET', errorCode: 'NO_COMPATIBLE_ASSET' });
        return { status: STATES.CURRENT, message: msg };
      }

      if (installed.platform === 'android' && platInfo.package_id && platInfo.package_id !== installed.packageId) {
        const msg = 'Update verification failed: incompatible package identifier.';
        setState({ status: STATES.FAILED, error: msg, errorCode: 'PACKAGE_ID_MISMATCH' });
        return { status: STATES.FAILED, message: msg, errorCode: 'PACKAGE_ID_MISMATCH' };
      }
      if (installed.platform === 'android' && platInfo.version_code && platInfo.version_code <= installed.buildCode) {
        const result = { status: STATES.CURRENT, message: "You're using the latest version of StreamVault.", version: installed.version };
        setState({ status: STATES.CURRENT, availableVersion: installed.version });
        return result;
      }

      const updateInfo = {
        status: STATES.UPDATE_AVAILABLE,
        version: relVersion,
        buildNumber: manifest.build_number || platInfo.version_code || 0,
        publishedAt: manifest.published_at || release.published_at || '',
        notes: manifest.notes || { summary: release.body || '', details: [] },
        asset: platInfo.asset,
        url: platInfo.url,
        sha256: String(platInfo.sha256).toLowerCase(),
        size: platInfo.size || 0,
        signingCertSha256: platInfo.signing_certificate_sha256 || '',
        packageId: platInfo.package_id || installed.packageId,
        versionCode: platInfo.version_code || 0,
        mandatory: !!manifest.mandatory,
      };
      setState({ status: STATES.UPDATE_AVAILABLE, availableVersion: relVersion, update: updateInfo });
      setDiag({
        installedVersion: installed.version,
        latestVersion: relVersion,
        channel: cfg.channel,
        repo: `${cfg.owner}/${cfg.repo}`,
        lastCheckAt: now,
        lastSuccessAt: now,
        httpStatus: resp.status,
        assetName: platInfo.asset,
        assetSize: platInfo.size || 0,
        signatureResult: 'VERIFIED',
        compatibility: 'COMPATIBLE',
        errorCode: 'UPDATE_AVAILABLE',
      });
      if (S.store) S.store.set(CACHE_KEY, { url, etag, checkedAt: now, result: updateInfo });
      return updateInfo;
    })().finally(() => { checkInFlight = null; });
    return checkInFlight;
  }

  /* ---------- Download & Install ---------- */
  async function downloadAndInstall(updateInfo, onProgress) {
    if (!updateInfo || !updateInfo.url || !updateInfo.sha256) throw new Error('Missing verified update metadata');
    if (!isTrustedGitHubUrl(updateInfo.url)) throw new Error('Untrusted update download host');
    if (downloadInFlight) return downloadInFlight;

    if (S.store) S.store.set(LOCK_KEY, { version: updateInfo.version, startedAt: Date.now() });
    downloadInFlight = (async () => {
      const p = detectPlatform(window.Studio?._internal?.A?.config || {});
      setState({ status: STATES.DOWNLOADING, progress: 0, downloaded: 0, total: updateInfo.size || 0 });

      if (p.platform === 'android') {
        const se = window.Capacitor?.Plugins?.StudioEngine;
        if (!se || !se.downloadAndVerifyUpdate) throw new Error('Native Android updater unavailable');
        let sub = null;
        if (se.addListener && onProgress) {
          sub = se.addListener('updateProgress', (ev) => {
            setState({ status: ev.status || STATES.DOWNLOADING, progress: ev.percent || 0, downloaded: ev.downloaded || 0, total: ev.total || updateInfo.size || 0 });
            onProgress(ev);
          });
        }
        try {
          const dl = await se.downloadAndVerifyUpdate({
            url: updateInfo.url,
            filename: sanitizeFilename(updateInfo.asset || 'StreamVault-Android.apk'),
            expectedSha256: updateInfo.sha256,
            expectedSize: updateInfo.size || 0,
            expectedPackageId: updateInfo.packageId || 'com.streamvault.app',
            expectedVersionCode: updateInfo.versionCode || 0,
            expectedCertSha256: updateInfo.signingCertSha256 || '',
          });
          setDiag({ downloadResult: 'OK', sha256Result: 'MATCH', compatibility: 'VERIFIED' });
          setState({ status: STATES.VERIFIED, stagedPath: dl.path });
          const perm = await se.canRequestPackageInstalls();
          if (perm && !perm.allowed) {
            setState({ status: STATES.WAITING_FOR_USER, error: 'Allow "Install unknown apps" for StreamVault in Android Settings to install the update.' });
            await se.openInstallPermissionSettings();
            return { status: STATES.WAITING_FOR_USER, needsPermission: true, stagedPath: dl.path };
          }
          setState({ status: STATES.INSTALLING });
          await se.launchApkInstaller({ path: dl.path });
          setState({ status: STATES.WAITING_FOR_USER });
          setDiag({ installResult: 'INSTALLER_LAUNCHED' });
          return { status: STATES.WAITING_FOR_USER };
        } catch (e) {
          const msg = (e && e.message) || 'Update failed';
          setDiag({ downloadResult: 'FAILED', errorCode: msg });
          setState({ status: STATES.FAILED, error: msg, errorCode: msg });
          throw e;
        } finally {
          if (sub && sub.remove) sub.remove();
          if (S.store) S.store.set(LOCK_KEY, null);
        }
      }

      if (p.platform === 'windows' && window.studioNative?.downloadAndInstallUpdate) {
        let unsub = null;
        if (window.studioNative.onUpdateProgress && onProgress) {
          unsub = window.studioNative.onUpdateProgress((ev) => {
            setState({ status: ev.status || STATES.DOWNLOADING, progress: ev.percent || 0, downloaded: ev.downloaded || 0, total: ev.total || updateInfo.size || 0 });
            onProgress(ev);
          });
        }
        try {
          const res = await window.studioNative.downloadAndInstallUpdate({
            url: updateInfo.url,
            filename: sanitizeFilename(updateInfo.asset || 'StreamVault-Setup.exe'),
            expectedSha256: updateInfo.sha256,
            expectedSize: updateInfo.size || 0,
          });
          setDiag({ downloadResult: 'OK', sha256Result: 'MATCH', installResult: res.status || 'LAUNCHED' });
          setState({ status: res.status || STATES.INSTALLING });
          return res;
        } catch (e) {
          const msg = (e && e.message) || 'Windows update failed';
          setDiag({ downloadResult: 'FAILED', errorCode: msg });
          setState({ status: STATES.FAILED, error: msg, errorCode: msg });
          throw e;
        } finally {
          if (unsub) unsub();
          if (S.store) S.store.set(LOCK_KEY, null);
        }
      }

      // Browser fallback: open verified GitHub release download URL
      if (S.store) S.store.set(LOCK_KEY, null);
      window.open(updateInfo.url, '_blank', 'noopener,noreferrer');
      setState({ status: STATES.COMPLETED });
      return { status: STATES.COMPLETED };
    })().finally(() => { downloadInFlight = null; });

    return downloadInFlight;
  }

  function skipVersion(v) {
    if (S.store) S.store.set(SKIP_KEY, String(v || ''));
  }
  function remindLater(hours = 24) {
    if (S.store) S.store.set(REMIND_KEY, Date.now() + hours * 3600 * 1000);
  }
  function shouldNotify(updateInfo) {
    if (!updateInfo || updateInfo.status !== STATES.UPDATE_AVAILABLE) return false;
    if (updateInfo.mandatory) return true;
    const skipped = S.store ? S.store.get(SKIP_KEY, '') : '';
    if (skipped && skipped === updateInfo.version) return false;
    const remindUntil = S.store ? S.store.get(REMIND_KEY, 0) : 0;
    if (remindUntil && Date.now() < remindUntil) return false;
    return true;
  }
  function getDiagnosticsText() {
    const d = getDiag();
    const st = getState();
    return [
      `StreamVault Update Diagnostics`,
      `Installed Version: ${d.installedVersion || '—'}`,
      `Latest Discovered: ${d.latestVersion || '—'}`,
      `Channel: ${d.channel || 'stable'}`,
      `Repository: ${d.repo || '—'}`,
      `Last Check: ${d.lastCheckAt ? new Date(d.lastCheckAt).toISOString() : '—'}`,
      `HTTP Status: ${d.httpStatus ?? '—'}`,
      `Asset: ${d.assetName || '—'} (${d.assetSize || 0} bytes)`,
      `Signature Result: ${d.signatureResult || '—'}`,
      `SHA-256 Result: ${d.sha256Result || '—'}`,
      `Compatibility: ${d.compatibility || '—'}`,
      `Download Result: ${d.downloadResult || '—'}`,
      `Install Result: ${d.installResult || '—'}`,
      `State: ${st.status || 'IDLE'}`,
      `Error Code: ${d.errorCode || st.errorCode || 'NONE'}`,
    ].join('\n');
  }

  S.updater = {
    STATES,
    parseSemver,
    compareSemver,
    isTrustedGitHubUrl,
    canonicalManifestBytes,
    verifyManifestSignature,
    selectEligibleRelease,
    getCfg,
    saveCfg,
    getState,
    setState,
    getDiag,
    getInstalledInfo,
    checkForUpdates,
    downloadAndInstall,
    skipVersion,
    remindLater,
    shouldNotify,
    getDiagnosticsText,
  };
})(window.Studio = window.Studio || {});
