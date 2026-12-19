/* Runtime for the standalone course: provides window.claude.use(...) on top of
   this server's API, so the same page works outside Claude.
   db    → /api/kv (path-addressed JSON documents)
   sample→ /api/ai (LLM on the server, keys never reach the browser)
   tts   → /api/tts (server voice; the page falls back to the browser voice)
   user  → a single owner, "me". */
(function () {
  const j = async (r) => { if (!r.ok) { const e = new Error('http ' + r.status); e.status = r.status; throw e } return r.json() };
  const snap = (docs) => ({ metadata: { fromCache: false }, docs: docs.map((d) => ({ id: d.id, data: () => d.data })) });
  const db = {
    doc(path) {
      return {
        set: (data) => fetch('/api/kv', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path, data }) }).then(j),
        delete: () => fetch('/api/kv?path=' + encodeURIComponent(path), { method: 'DELETE' }).then(j),
        get: () => fetch('/api/kv?path=' + encodeURIComponent(path), { cache: 'no-store' }).then(j).then((r) => ({ exists: r.exists, data: () => r.data })),
      };
    },
    collection(coll) {
      const get = () => fetch('/api/kv?coll=' + encodeURIComponent(coll), { cache: 'no-store' }).then(j).then((r) => snap(r.docs || []));
      return {
        get,
        onSnapshot(cb, onErr) {
          let alive = true, last = '';
          const tick = () => get().then((s) => { const k = JSON.stringify(s.docs.map((d) => [d.id, d.data()])); if (alive && k !== last) { last = k; cb(s) } }).catch((e) => onErr && onErr(e));
          tick(); const iv = setInterval(() => { if (document.visibilityState === 'visible') tick() }, 30000);
          return () => { alive = false; clearInterval(iv) };
        },
      };
    },
  };
  const sample = {
    async json(prompt) {
      const r = await fetch('/api/ai', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prompt }) });
      if (r.status === 429) { const e = new Error('rate limited'); e.code = 'rate_limited'; throw e }
      if (!r.ok) { const e = new Error('ai failed'); e.code = r.status === 503 ? 'unavailable' : 'failed'; throw e }
      return r.json();
    },
  };
  let ttsOk = null, audio = null;
  const tts = {
    async speak(text, opts) {
      opts = opts || {};
      if ((opts.language || 'en') !== 'en') { const e = new Error('lang'); e.code = 'unsupported'; throw e }
      if (ttsOk === false) { const e = new Error('no tts'); e.code = 'not_granted'; throw e }
      const r = await fetch('/api/tts', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text }) });
      if (r.status === 503) { ttsOk = false; const e = new Error('no tts'); e.code = 'not_granted'; throw e }
      if (!r.ok) throw new Error('tts failed');
      ttsOk = true;
      const url = URL.createObjectURL(await r.blob());
      if (audio) audio.pause();
      audio = new Audio(url); audio.playbackRate = opts.rate || 1;
      await audio.play().catch(() => {});
    },
  };
  const user = { id: async () => 'me' };
  const caps = { db, sample, tts, user };
  window.claude = { use: async (name) => { if (caps[name]) return caps[name]; throw new Error('unknown capability ' + name) } };
})();
