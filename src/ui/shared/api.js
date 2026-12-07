(function (S) {
  /* Browsers talk to the server that served the page; the Windows app talks to its private local engine;
     the Android app answers requests on the phone itself (see native-backend.js). */
  let sessionPromise = null;
  const api = S.api = {
    get base() { return ''; },
    get session() { return S.store.get('session', ''); },
    url(p) { return api.base + p; },
    async ensureSession(force) {
      if (api.session && !force) return api.session;
      if (!sessionPromise) sessionPromise = fetch(api.url('/api/session'), { method: 'POST' }).then(async (r) => { if (!r.ok) throw new Error(r.status === 429 ? 'Too many new sessions from this network. Try again later.' : 'The server could not start a session.'); const j = await r.json(); S.store.set('session', j.token); return j.token; }).finally(() => { sessionPromise = null; });
      return sessionPromise;
    },
    async req(method, path, body, opts = {}, retried = false) {
      if (S.native && S.native.active) return S.native.handle(method, path, body); // standalone Android app: no server involved
      try { await api.ensureSession(); } catch (e) { if (e.message.startsWith('Too many') || e.message.startsWith('The server')) throw e; const n = new Error('The server is not reachable right now.'); n.network = true; throw n; }
      const headers = { 'X-Session-Id': api.session }; let payload;
      if (body instanceof FormData) payload = body; else if (body !== undefined) { headers['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
      const ctl = new AbortController(); const to = setTimeout(() => ctl.abort(), opts.timeout || 60000); let res;
      try { res = await fetch(api.url(path), { method, headers, body: payload, signal: ctl.signal }); }
      catch { clearTimeout(to); const e = new Error('The server is not reachable right now. Check your connection.'); e.network = true; throw e; }
      clearTimeout(to);
      if (res.status === 401 && res.headers.get('X-Session') === 'expired' && !retried) { await api.ensureSession(true); return api.req(method, path, body, opts, true); }
      let data = null; try { data = await res.json(); } catch { }
      if (!res.ok) { const d = data && data.detail; const e = new Error(typeof d === 'string' ? d : Array.isArray(d) ? 'Some fields are invalid.' : `Request failed (${res.status})`); e.status = res.status; if (res.status >= 502 && res.status <= 504) e.network = true; throw e; }
      return data;
    },
    get: (p) => api.req('GET', p), post: (p, b) => api.req('POST', p, b ?? {}), put: (p, b) => api.req('PUT', p, b), del: (p) => api.req('DELETE', p),
    info: (url) => api.req('POST', '/api/info', { url }, { timeout: 120000 }),
    async fileLink(id, inline) { const r = await api.get(`/api/file-link/${id}?inline=${inline ? 1 : 0}`); return api.url(r.url); },
    async health() {
      for (let i = 0; i < 3; i++) {
        const ctl = new AbortController(); const to = setTimeout(() => ctl.abort(), 8000);
        try { const r = await fetch(api.url('/api/health'), { signal: ctl.signal }); clearTimeout(to); if (r.ok) { const j = await r.json(); if (j.ready) return j; } } catch { clearTimeout(to); }
        await new Promise((r) => setTimeout(r, 800 * (i + 1)));
      }
      return null;
    }
  };
})(window.Studio);
