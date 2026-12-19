/* Runtime for the standalone course: provides window.claude.use(...) on top of
   this server's API, so the same page works outside Claude.
   db    → /api/kv (path-addressed JSON documents)
   sample→ /api/ai (LLM on the server, keys never reach the browser)
   tts   → /api/tts (server voice; the page falls back to the browser voice)
   user  → the signed-in account (/api/auth/me); no session → /login.html. */
(function () {
  const go = () => location.replace('/login.html');
  const mePromise = fetch('/api/auth/me', { cache: 'no-store' }).then((r) => {
    if (r.status === 401) { go(); return new Promise(() => {}) }
    if (!r.ok) throw new Error('me ' + r.status);
    return r.json();
  });
  // Words and progress are also cached in this browser: never mix two accounts.
  mePromise.then((me) => {
    let prev = null; try { prev = localStorage.getItem('acct_uid') } catch (e) {}
    if (prev !== me.id) {
      try { Object.keys(localStorage).filter((k) => k.startsWith('me_')).forEach((k) => localStorage.removeItem(k)); localStorage.setItem('acct_uid', me.id) } catch (e) {}
      if (prev) location.reload();
    }
  }).catch(() => {});
  const j = async (r) => { if (r.status === 401) { go(); return new Promise(() => {}) } if (!r.ok) { const e = new Error('http ' + r.status); e.status = r.status; throw e } return r.json() };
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
      if (r.status === 401) { go(); return new Promise(() => {}) }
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
      if (r.status === 503 || r.status === 429) { if (r.status === 503) ttsOk = false; const e = new Error('no tts'); e.code = 'not_granted'; throw e }
      if (!r.ok) throw new Error('tts failed');
      ttsOk = true;
      const url = URL.createObjectURL(await r.blob());
      if (audio) audio.pause();
      audio = new Audio(url); audio.playbackRate = opts.rate || 1;
      await audio.play().catch(() => {});
    },
  };
  const user = { id: async () => (await mePromise).id };

  // Account block in Settings (the page calls window.__acct.render(el)).
  const h = (s) => String(s || '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  window.__acct = {
    async render(el) {
      if (!el) return;
      let me; try { me = await fetch('/api/auth/me', { cache: 'no-store' }).then((r) => r.json()) } catch (e) { return }
      const row = (l, sub, c) => `<div class="srow"><span>${l}${sub ? `<small>${sub}</small>` : ''}</span><div>${c}</div></div>`;
      const tg = me.telegram || {};
      const tgCell = !tg.available ? '<span class="muted">Not set up on the server</span>'
        : tg.linked ? '<div class="chips"><button class="on" type="button" disabled>Connected</button><button type="button" data-acct="tg-off">Disconnect</button></div>'
        : '<div class="chips"><button type="button" data-acct="tg-on">Connect</button></div>';
      el.innerHTML = row('Account', h(me.name ? me.name + ' · ' + me.email : me.email), '<div class="chips"><button type="button" data-acct="out">Sign out</button></div>')
        + row('Telegram bot', 'Send a word to the bot and it lands in your Words.', tgCell)
        + '<div id="acct-tg"></div>'
        + row('Today', `AI requests ${me.usage.ai} of ${me.limits.ai} · voice ${me.usage.tts} of ${me.limits.tts}`, '');
      el.onclick = async (e) => {
        const b = e.target.closest('[data-acct]'); if (!b) return;
        const a = b.dataset.acct;
        if (a === 'out') {
          await fetch('/api/auth/logout', { method: 'POST' }).catch(() => {});
          try { Object.keys(localStorage).filter((k) => k.startsWith('me_') || k === 'acct_uid').forEach((k) => localStorage.removeItem(k)) } catch (e) {}
          go();
        }
        if (a === 'tg-off') { await fetch('/api/auth/telegram', { method: 'DELETE' }); this.render(el) }
        if (a === 'tg-on') {
          const { code } = await fetch('/api/auth/telegram', { method: 'POST' }).then((r) => r.json());
          const link = tg.bot ? `https://t.me/${tg.bot}?start=${code}` : '';
          el.querySelector('#acct-tg').innerHTML = `<div class="srow"><span>${link ? `Open <a href="${link}" target="_blank" rel="noopener">@${h(tg.bot)}</a> and press Start.` : 'Send this to the bot:'}<small>Or send the bot: <code>/link ${code}</code></small></span><div class="chips"><button type="button" data-acct="tg-check">Done</button></div></div>`;
          if (link) window.open(link, '_blank', 'noopener');
        }
        if (a === 'tg-check') this.render(el);
      };
    },
  };
  const caps = { db, sample, tts, user };
  window.claude = { use: async (name) => { if (caps[name]) return caps[name]; throw new Error('unknown capability ' + name) } };
})();
