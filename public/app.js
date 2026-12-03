(() => {
  'use strict';
  const TABS = [
    { id: 'all', label: 'All' },
    { id: 'game-jams', label: 'Game Jams' },
    { id: 'gamedev-tools', label: 'Unreal & Blender' },
    { id: 'ai-tech', label: 'AI & Tech' },
    { id: 'tech-channels', label: 'Tech Channels' },
    { id: 'hardware-prices', label: 'RAM & Laptops' },
  ];
  const CHIPS = ['DDR5', 'Laptop', 'Blender', 'Unreal', 'LLM', 'RTX'];
  const LABELS = ['Rumor', 'Review', 'Launch', 'Confirmed', 'Analysis'];
  const VIEWS = ['feed', 'calendar', 'digest', 'more'];
  const CAL_KINDS = [['all', 'All'], ['event', 'Events'], ['software', 'Software'], ['jam', 'Jams'], ['reported', 'Reported']];

  const $ = (s) => document.querySelector(s);
  // inside the Android app the pages are bundled, so API calls go to the server the user entered
  const CAP = window.Capacitor;
  const NATIVE = !!(CAP && CAP.isNativePlatform && CAP.isNativePlatform());
  const LN = NATIVE ? CAP.Plugins?.LocalNotifications : null;
  const PN = NATIVE ? CAP.Plugins?.PushNotifications : null;
  const savedServer = (() => { try { return localStorage.getItem('sd-server') || ''; } catch { return ''; } })();
  window.SD_API = NATIVE ? savedServer.replace(/\/+$/, '') : '';
  const API = () => window.SD_API || '';
  const state = { items: [], counts: {}, sources: {}, tab: 'all', q: '', label: '', india: false, lastUpdated: null, offline: null, savedOnly: false, intro: true, view: 'feed', calKind: 'all', digestId: null };
  const safe = (fn) => { try { return fn(); } catch { return null; } };
  const lsGet = (k) => safe(() => localStorage.getItem(k));
  const lsSet = (k, v) => safe(() => localStorage.setItem(k, v));
  const esc = (s = '') => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  // last good answer from the server is kept on the phone, so the app still shows something with no signal
  const getJson = async (u) => {
    try {
      const r = await fetch(API() + u, { cache: 'no-store' });
      if (!r.ok) throw new Error(r.status);
      const j = await r.json();
      lsSet('sd-c:' + u, JSON.stringify({ t: Date.now(), j }));
      state.offline = null;
      return j;
    } catch (e) {
      const c = safe(() => JSON.parse(lsGet('sd-c:' + u) || 'null'));
      if (c && c.j) { state.offline = c.t; return c.j; }
      throw e;
    }
  };
  const keyHeader = () => { const k = lsGet('sd-key'); return k ? { 'x-key': k } : {}; };
  async function post(u, body) {
    const r = await fetch(API() + u, { method: 'POST', headers: { ...keyHeader(), ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
    if (r.status === 401) { const e = new Error('locked'); e.locked = true; throw e; }
    return r.json();
  }

  /* ---------- personal settings kept on this device ---------- */
  const prefs = Object.assign({ saved: [], read: [], muteWords: [], muteSources: [], watch: [], alerted: [] }, safe(() => JSON.parse(lsGet('sd-prefs') || '{}')) || {});
  const savePrefs = () => { prefs.read = prefs.read.slice(-600); prefs.alerted = prefs.alerted.slice(-300); lsSet('sd-prefs', JSON.stringify(prefs)); };
  const isSaved = (id) => prefs.saved.some((x) => x.id === id);
  const priceNum = (p) => { const m = String(p || '').replace(/,/g, '').match(/\d+(?:\.\d+)?/); return m ? parseFloat(m[0]) : null; };
  const hayOf = (it) => `${it.title} ${it.summary || ''}`.toLowerCase();
  const muted = (it) => prefs.muteSources.includes(it.source) || prefs.muteWords.some((w) => hayOf(it).includes(w));
  const watchHit = (it) => it.category === 'hardware-prices' && prefs.watch.find((w) => {
    const terms = w.term.toLowerCase().split(/\s+/).filter(Boolean);
    if (!terms.every((t) => hayOf(it).includes(t))) return false;
    if (w.max) { const n = priceNum(it.meta?.price); if (n == null || n > w.max) return false; }
    return true;
  });
  state.india = lsGet('sd-india') === '1';

  function ago(iso) {
    const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
    if (s < 90) return 'just now';
    if (s < 3600) return Math.floor(s / 60) + 'm ago';
    if (s < 86400) return Math.floor(s / 3600) + 'h ago';
    if (s < 86400 * 30) return Math.floor(s / 86400) + 'd ago';
    return new Date(iso).toLocaleDateString();
  }
  function compact(n) {
    if (n >= 10000) return Math.round(n / 1000) + 'K';
    if (n >= 1000) return (n / 1000).toFixed(1).replace('.0', '') + 'K';
    return String(n);
  }
  function span(ms) {
    const d = Math.floor(ms / 864e5), h = Math.floor((ms % 864e5) / 36e5), m = Math.floor((ms % 36e5) / 6e4);
    return d > 0 ? `${d}d ${h}h` : h > 0 ? `${h}h ${m}m` : `${m}m`;
  }
  function jamWhen(j) {
    const m = j.meta || {}, now = Date.now();
    const start = m.start && new Date(m.start).getTime(), end = m.end && new Date(m.end).getTime();
    if (start && start > now) return 'Starts in ' + span(start - now);
    if (end && end > now) return 'Ends in ' + span(end - now);
    return m.status === 'upcoming' ? 'Starting soon' : 'Running now';
  }

  /* ---------- feed layout (desktop packs rows; phones show list rows via CSS) ---------- */
  function sizes(n) {
    if (!n) return [];
    const out = ['splash'];
    let r = n - 1, k = 0;
    while (r >= 5) { out.push(...(k % 2 ? ['', 'wide', '', '', ''] : ['wide', '', '', '', ''])); r -= 5; k++; }
    if (r === 1) out.push('full');
    else if (r === 2) out.push('half', 'half');
    else if (r === 3) out.push('', '', '');
    else if (r === 4) out.push('half', 'half', 'half', 'half');
    return out;
  }

  const artSrc = (it) => `${API()}/api/art?c=${encodeURIComponent(it.category)}&s=${encodeURIComponent(it.title)}`;
  const imgSrc = (it) => (it.image ? `${API()}/api/img?u=${encodeURIComponent(it.image)}` : artSrc(it));

  function art(it) {
    const m = it.meta || {};
    let right = '', left = `<span class="cap">${esc(it.source)}</span>`;
    if (it.category === 'game-jams') {
      right = `<div class="burst"><b>${esc(compact(m.participants || 0))}<small>joined</small></b></div>`;
      left += `<span class="cap">${esc(jamWhen(it))}</span>`;
    } else if (it.category === 'hardware-prices') {
      right = m.price
        ? `<div class="burst red"><b>${esc(m.price)}<small>${esc(m.retailer || 'deal')}</small></b></div>`
        : `<div class="burst red"><b>Deal<small>${esc(m.retailer || 'see post')}</small></b></div>`;
      if (m.score) left += `<span class="cap">${m.score} upvotes</span>`;
    } else if (it.category === 'tech-channels') {
      right = `<div class="burst${m.hot ? ' red' : ''}"><b>${esc(compact(m.views || 0))}<small>views</small></b></div>`;
      if (m.hot) left += `<span class="cap">Beating its usual views</span>`;
    } else if (it.category === 'ai-tech') {
      if (m.coverage > 1) left += `<span class="cap">Covered by ${m.coverage}</span>`;
      if (m.score) right = `<div class="bubble">${esc(compact(m.score))}<small>${m.subreddit ? 'r/' + esc(m.subreddit) : 'Hacker News'}</small></div>`;
      else if (m.firstParty) right = `<div class="bubble">Official<small>from the lab</small></div>`;
    } else if (it.category === 'gamedev-tools') {
      if (m.version) right = `<div class="ver">${esc(/^\d/.test(m.version) ? 'v' + m.version : m.version)}</div>`;
      left += `<span class="cap">${m.kind === 'tag' ? 'New tag' : m.kind === 'community' ? 'Community buzz' : m.prerelease ? 'Pre-release' : 'Release news'}</span>`;
    }
    const shot = `<img class="shot" src="${imgSrc(it)}" data-art="${artSrc(it)}" alt="" loading="lazy" decoding="async">`;
    const play = it.category === 'tech-channels' ? '<span class="play" aria-hidden="true"></span>' : '';
    return `<div class="art has-img${it.image ? '' : ' gen'}">${shot}${play}<div class="art-left">${left}</div>${right}</div>`;
  }

  function panel(it, size, i) {
    const m = it.meta || {};
    const extra = [`<span class="tag src">${esc(it.source)}</span>`, `<span class="tag">${esc(ago(it.publishedAt))}</span>`];
    if (m.label) extra.push(`<span class="tag lab ${esc(m.label)}">${esc(m.label)}</span>`);
    if (m.region === 'IN') extra.push('<span class="tag in">India</span>');
    const w = watchHit(it);
    if (w) extra.unshift(`<span class="tag watch">Watching: ${esc(w.term)}</span>`);
    if (m.also?.length) extra.push(`<span class="tag alt">Also: ${esc(m.also.slice(0, 3).join(', '))}</span>`);
    if (m.comments) extra.push(`<span class="tag alt">${m.comments} comments</span>`);
    const thread = m.hn || (m.thread && m.thread !== it.url ? m.thread : null);
    if (thread) extra.push(`<span class="tag alt" data-hn="${esc(thread)}">${m.hn ? 'HN thread' : 'Reddit thread'}</span>`);
    const sv = isSaved(it.id);
    const acts = `<div class="acts"><button class="act${sv ? ' on' : ''}" type="button" data-save="${esc(it.id)}" aria-pressed="${sv}" aria-label="${sv ? 'Remove from saved' : 'Save story'}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 4h10v16l-5-4-5 4z"/></svg></button><button class="act" type="button" data-share="${esc(it.id)}" aria-label="Share story"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 15V4M8 8l4-4 4 4M5 13v7h14v-7"/></svg></button></div>`;
    return `<a class="panel ${size}${prefs.read.includes(it.id) ? ' read' : ''}" data-id="${esc(it.id)}" data-cat="${esc(it.category)}" style="--i:${Math.min(i, 12)}" href="${esc(it.url)}" target="_blank" rel="noopener noreferrer">
      ${acts}
      ${art(it)}
      <div class="body">
        <h2 class="head">${esc(it.title)}</h2>
        ${it.summary ? `<p class="text">${esc(it.summary)}</p>` : ''}
        <div class="byline">${extra.join('')}</div>
      </div>
    </a>`;
  }

  const matches = (it) => {
    if (muted(it)) return false;
    if (state.tab !== 'all' && it.category !== state.tab) return false;
    if (state.india && it.meta?.region !== 'IN') return false;
    if (state.label && it.meta?.label !== state.label) return false;
    if (!state.q) return true;
    const hay = `${it.title} ${it.summary} ${it.source} ${it.meta?.retailer || ''}`.toLowerCase();
    return state.q.toLowerCase().split(/\s+/).filter(Boolean).every((t) => hay.includes(t));
  };

  function renderFeed() {
    const qOk = (it) => !state.q || state.q.toLowerCase().split(/\s+/).filter(Boolean).every((t) => hayOf(it).includes(t));
    const list = state.savedOnly ? prefs.saved.filter(qOk) : state.items.filter(matches);
    const feed = $('#feed');
    if (!list.length) {
      feed.className = 'comic';
      const why = state.india ? 'No India stories in this section yet. Turn off the India filter to see everything.' : 'Clear the filter or try another section.';
      feed.innerHTML = state.savedOnly
        ? `<div class="empty"><b>Nothing saved</b>Tap the bookmark on any story to keep it here.</div>`
        : state.items.length
        ? `<div class="empty"><b>Nothing here</b>${why}</div>`
        : `<div class="empty"><b>Blank page</b>No stories yet. Press Refresh to pull today's issue.</div>`;
      return;
    }
    const sz = sizes(list.length);
    feed.className = 'comic' + (state.intro ? ' intro' : '');
    feed.innerHTML = list.map((it, i) => panel(it, sz[i], i)).join('');
    state.intro = false;
  }

  function renderTabs() {
    $('#tabs').innerHTML = TABS.map((t) => {
      const n = state.items.filter((i) => !muted(i) && (t.id === 'all' || i.category === t.id)).length;
      return `<button class="tab" role="tab" data-tab="${t.id}" aria-selected="${state.tab === t.id}">${esc(t.label)}<span class="n">${n}</span></button>`;
    }).join('');
  }
  function renderChips() {
    const present = new Set(state.items.map((i) => i.meta?.label).filter(Boolean));
    const hasIn = state.items.some((i) => i.meta?.region === 'IN');
    $('#chips').innerHTML =
      `<button class="chip${state.savedOnly ? ' on' : ''}" data-saved type="button" aria-pressed="${state.savedOnly}">Saved (${prefs.saved.length})</button>` +
      (hasIn || state.india ? `<button class="chip india${state.india ? ' on' : ''}" data-india type="button" aria-pressed="${state.india}">India</button>` : '') +
      LABELS.filter((l) => present.has(l)).map((l) => `<button class="chip${state.label === l ? ' on' : ''}" data-label="${l}" type="button">${l}</button>`).join('') +
      CHIPS.map((c) => `<button class="chip${state.q.toLowerCase() === c.toLowerCase() ? ' on' : ''}" data-chip="${c}" type="button">${c}</button>`).join('');
  }
  function renderJams() {
    const jams = state.items.filter((i) => i.category === 'game-jams').sort((a, b) => (b.meta?.participants || 0) - (a.meta?.participants || 0)).slice(0, 4);
    $('#jams').hidden = !jams.length;
    $('#jam-strip').innerHTML = jams.map((j) => `<a class="jam has-cover" href="${esc(j.url)}" target="_blank" rel="noopener noreferrer">
      <img class="jam-cover" src="${imgSrc(j)}" data-art="${artSrc(j)}" alt="" loading="lazy" decoding="async">
      <div class="burst sm"><b>${esc(compact(j.meta?.participants || 0))}<small>joined</small></b></div>
      <div class="jam-name">${esc(j.title)}</div>
      <div class="jam-when">${esc(jamWhen(j))}</div></a>`).join('');
  }
  function renderHeader() {
    const d = new Date();
    const day = Math.floor((d - new Date(d.getFullYear(), 0, 0)) / 864e5);
    $('#issue').textContent = `Issue #${day}, ${d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })}`;
    $('#updated').textContent = state.offline ? `Offline. Saved copy from ${ago(new Date(state.offline).toISOString())}` : state.lastUpdated ? `Updated ${ago(state.lastUpdated)}` : 'No issue printed yet';
  }
  const badSources = () => Object.entries(state.sources || {}).filter(([, v]) => !v.ok || (v.failStreak || 0) > 0);
  function renderSources() {
    const bad = Object.entries(state.sources || {}).filter(([, v]) => !v.ok).map(([k]) => k);
    const skipped = Object.values(state.sources || {}).flatMap((v) => v.partial || []);
    const el = $('#sources');
    el.hidden = !bad.length && !skipped.length;
    el.innerHTML = (bad.length ? `<b>${bad.length} source${bad.length > 1 ? 's' : ''} did not answer:</b> ${esc(bad.join(', '))}. Showing the last good copy. ` : '') +
      (skipped.length > 3
        ? `<details><summary><b>${skipped.length} feeds skipped</b> (tap to see which)</summary>${esc(skipped.map((x) => x.split(':')[0]).join(', '))}.</details>`
        : skipped.length ? `<b>Skipped:</b> ${esc(skipped.map((x) => x.split(':')[0]).join(', '))}.` : '') +
      ' <a href="#more"><b>Source health</b></a>';
    $('#nav-dot').hidden = !bad.length;
  }
  function renderAll() { renderHeader(); renderJams(); renderTabs(); renderChips(); renderSources(); renderFeed(); checkWatch(); }

  async function load() {
    try {
      if (NATIVE && !API()) { $('#updated').textContent = 'Set your server in More'; return; }
      const j = await getJson('/api/feed');
      Object.assign(state, { items: j.items || [], counts: j.counts || {}, sources: j.sources || {}, lastUpdated: j.lastUpdated });
      renderAll();
    } catch {
      $('#updated').textContent = 'Offline. Showing the last saved issue';
    }
  }

  /* ---------- calendar ---------- */
  const dayMs = 864e5;
  const dOf = (s) => new Date(s + 'T00:00:00');
  const todayStr = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  function countdown(e) {
    const t = todayStr();
    if (e.date <= t && e.end >= t) return 'Happening now';
    const n = Math.round((dOf(e.date) - dOf(t)) / dayMs);
    return n === 1 ? 'Tomorrow' : `In ${n} days`;
  }
  async function renderCalendar() {
    const box = $('#cal');
    let events = [];
    try { events = (await getJson('/api/calendar')).events || []; } catch { box.innerHTML = '<div class="empty"><b>Offline</b>The calendar needs a connection the first time.</div>'; return; }
    $('#cal-filters').innerHTML = CAL_KINDS.map(([k, l]) => `<button class="chip${state.calKind === k ? ' on' : ''}" data-cal="${k}" type="button">${l}</button>`).join('');
    const list = events.filter((e) => state.calKind === 'all' || e.kind === state.calKind);
    if (!list.length) { box.innerHTML = '<div class="empty"><b>Nothing scheduled</b>No upcoming dates in this group. Add your own in data/calendar.custom.json.</div>'; return; }
    let month = '', html = '';
    for (const e of list) {
      const m = dOf(e.date).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
      if (m !== month) { month = m; html += `<h3 class="cal-month">${esc(m)}</h3>`; }
      const ds = dOf(e.date), de = dOf(e.end), multi = e.end !== e.date;
      const mon = ds.toLocaleDateString(undefined, { month: 'short' });
      const dateBlock = multi
        ? `<div class="ev-date range"><b>${ds.getDate()}-${de.getDate()}</b><small>${esc(mon)}${de.getMonth() !== ds.getMonth() ? '-' + esc(de.toLocaleDateString(undefined, { month: 'short' })) : ''}</small></div>`
        : `<div class="ev-date"><b>${ds.getDate()}</b><small>${esc(mon)}</small></div>`;
      const kindLabel = { event: 'Event', software: 'Software', jam: 'Jam', reported: 'Reported' }[e.kind] || 'Event';
      const meta = [`<span class="tag">${esc(kindLabel)}</span>`, `<span class="tag alt">${esc(countdown(e))}</span>`];
      if (e.where) meta.push(`<span class="tag alt">${esc(e.where)}</span>`);
      if (e.region === 'IN') meta.push('<span class="tag in">India</span>');
      const note = e.kind === 'reported' ? (e.note || 'Date as reported by the outlet') + '. Not confirmed.' : e.note;
      html += `<a class="ev${countdown(e) === 'Happening now' ? ' now' : ''}" data-kind="${esc(e.kind)}" href="${esc(e.url || '#')}" target="_blank" rel="noopener noreferrer">${dateBlock}
        <div class="ev-body"><h4 class="ev-title">${esc(e.title)}</h4><div class="ev-meta">${meta.join('')}<span class="tag alt">${esc(e.source || '')}</span></div>${note ? `<p class="ev-note">${esc(note)}</p>` : ''}</div></a>`;
    }
    box.innerHTML = html;
  }

  /* ---------- daily digest ---------- */
  function digestHtml(d) {
    if (!d) return '<div class="empty"><b>No digest yet</b>The first one is built at the next 7:00 or 19:00 run. Tap Build now to make one from the current feed.</div>';
    const items = d.items.map((i, k) => `<a class="dg" data-cat="${esc(i.category)}" href="${esc(i.url)}" target="_blank" rel="noopener noreferrer">
      <div class="dg-n">${k + 1}</div>
      <div class="dg-body">
        ${i.image ? `<img class="dg-img" src="${API()}/api/img?u=${encodeURIComponent(i.image)}" alt="" loading="lazy">` : ''}
        <h3 class="head">${esc(i.title)}</h3>
        ${i.summary ? `<p class="text">${esc(i.summary)}</p>` : ''}
        <div class="byline">${i.why ? `<span class="dg-why">${esc(i.why)}</span>` : ''}<span class="tag alt">${esc(i.source)}</span>${i.region === 'IN' ? '<span class="tag in">India</span>' : ''}</div>
      </div></a>`).join('');
    const up = (d.upNext || []).length
      ? `<div class="dg-up"><h3>Coming up</h3><div class="cal">${d.upNext.map((e) => `<a class="ev" data-kind="${esc(e.kind)}" href="${esc(e.url || '#')}" target="_blank" rel="noopener noreferrer"><div class="ev-date"><b>${dOf(e.date).getDate()}</b><small>${esc(dOf(e.date).toLocaleDateString(undefined, { month: 'short' }))}</small></div><div class="ev-body"><h4 class="ev-title">${esc(e.title)}</h4></div></a>`).join('')}</div></div>`
      : '';
    return items + up;
  }
  async function renderDigest(id) {
    try {
      const idx = await getJson('/api/digest');
      state.channels = idx.channels || {};
      const sel = id || state.digestId;
      const d = sel && sel !== idx.latest?.id ? await getJson('/api/digest/' + encodeURIComponent(sel)) : idx.latest;
      state.digestId = d?.id || null;
      $('#digest-sub').textContent = d ? `${d.edition} edition, built ${ago(d.generatedAt)}. Five stories worth your time.` : 'The five stories worth your time, built at 7:00 and 19:00.';
      $('#digest-history').innerHTML = (idx.history || []).slice(0, 8).map((h) => `<button class="chip${h.id === state.digestId ? ' on' : ''}" data-dg="${esc(h.id)}" type="button">${esc(new Date(h.generatedAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }))} ${esc(h.edition)}</button>`).join('');
      $('#digest').innerHTML = digestHtml(d);
      const ch = state.channels;
      $('#digest-send').textContent = ch.telegram || ch.discord ? 'Build and send now' : 'Build now';
    } catch {
      $('#digest').innerHTML = '<div class="empty"><b>Offline</b>The digest needs a connection the first time.</div>';
    }
  }

  /* ---------- more: install, config, source health ---------- */
  let deferred = null;
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferred = e; renderInstall(); });
  window.addEventListener('appinstalled', () => { deferred = null; renderInstall(); });
  function renderInstall() {
    const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
    const ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
    const el = $('#install');
    if (standalone) el.innerHTML = '<p class="muted-line"><span class="ok-dot"></span>Installed. You are using the app.</p>';
    else if (deferred) el.innerHTML = '<button class="btn" id="do-install" type="button">Install app</button>';
    else if (ios) el.innerHTML = '<p class="muted-line">In Safari, tap Share, then <b>Add to Home Screen</b>.</p>';
    else el.innerHTML = '<p class="muted-line">Open the browser menu and choose <b>Install app</b> or <b>Add to Home screen</b>.</p>';
  }
  const ymd = (iso) => (iso ? ago(iso) : 'never');
  async function renderMore() {
    renderInstall(); renderPrefs();
    try {
      const h = await getJson('/api/health');
      const c = h.config || {};
      $('#config').innerHTML = [
        ['Telegram digest', c.telegram, 'Set TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID'],
        ['Discord digest', c.discord, 'Set DISCORD_WEBHOOK_URL'],
        ['Claude summaries', c.aiSummaries, 'Set ANTHROPIC_API_KEY. Plain extracts are used until then'],
        ['Phone push alerts', c.push, 'Set FIREBASE_SERVICE_ACCOUNT on the server' + (c.push ? '' : '. Until then the app uses local reminders')],
        ['Backup to GitHub', c.backup, 'Set BACKUP_GITHUB_TOKEN and BACKUP_GITHUB_REPO' + (c.backupError ? '. Last error: ' + c.backupError : '')],
        ['GitHub token', c.githubToken, 'Optional, raises the API limit for release checks'],
      ].map(([n, on, hint]) => `<div class="row"><span><b><i class="${on ? 'ok-dot' : 'no-dot'}"></i>${n}</b><small>${on ? 'On' + (n === 'Phone push alerts' ? `, ${c.pushDevices || 0} phone${c.pushDevices === 1 ? '' : 's'} registered` : n === 'Backup to GitHub' && c.backupError ? '. Last error: ' + esc(c.backupError) : '') : hint}</small></span></div>`).join('');
      const entries = Object.entries(h.sources || {}).sort((a, b) => (a[1].ok - b[1].ok) || a[0].localeCompare(b[0]));
      const bad = entries.filter(([, v]) => !v.ok).length;
      $('#health-sum').textContent = entries.length ? `${entries.length - bad} of ${entries.length} sources answered on the last run${h.lastUpdated ? ', ' + ago(h.lastUpdated) : ''}.` : 'No refresh has run yet.';
      $('#health').innerHTML = '<div class="hl">' + entries.map(([name, v]) => {
        const status = !v.ok ? ['Down', 'bad'] : v.count === 0 ? ['Empty', 'warn'] : (v.partial || []).length ? ['Partial', 'warn'] : ['OK', ''];
        const hist = (v.history || []).map((x) => `<i class="${x ? '' : 'f'}"></i>`).join('');
        const streak = v.failStreak ? `<span>Failed ${v.failStreak}x in a row</span>` : v.zeroStreak > 1 ? `<span>Empty ${v.zeroStreak}x in a row</span>` : '';
        return `<div class="hl-row"><div class="hl-top"><span class="hl-name">${esc(name)}</span><span class="stat ${status[1]}">${status[0]}</span></div>
          <div class="hl-meta"><span>${v.count ?? 0} stories</span><span>${v.ms ?? 0} ms</span><span>Last good: ${esc(ymd(v.lastOk))}</span>${streak}<span class="hist" title="Last runs">${hist}</span></div>
          ${v.error ? `<p class="hl-err">${esc(v.error)}</p>` : ''}
          ${(v.partial || []).length ? `<details><summary>${v.partial.length} skipped</summary>${esc(v.partial.join('; '))}</details>` : ''}</div>`;
      }).join('') + '</div>';
      state.sources = h.sources || state.sources;
      $('#nav-dot').hidden = !entries.some(([, v]) => !v.ok);
    } catch {
      $('#health').innerHTML = '<div class="empty"><b>Offline</b>Health data needs a connection.</div>';
    }
  }

  /* ---------- navigation ---------- */
  function show(view, scroll = true) {
    if (!VIEWS.includes(view)) view = 'feed';
    state.view = view;
    VIEWS.forEach((v) => { $('#view-' + v).hidden = v !== view; });
    document.querySelectorAll('#nav button').forEach((b) => (b.dataset.view === view ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current')));
    if (scroll) window.scrollTo(0, 0);
    if (view === 'calendar') renderCalendar();
    if (view === 'digest') renderDigest();
    if (view === 'more') renderMore();
  }
  $('#nav').addEventListener('click', (e) => { const b = e.target.closest('[data-view]'); if (b) location.hash = b.dataset.view; });
  window.addEventListener('hashchange', () => show(location.hash.slice(1)));

  /* ---------- sound-effect stamp ---------- */
  function sfx(word, sub) {
    const el = $('#sfx');
    el.innerHTML = `<div><span>${esc(word)}</span>${sub ? `<small>${esc(sub)}</small>` : ''}</div>`;
    el.hidden = false;
    clearTimeout(sfx._t);
    sfx._t = setTimeout(() => (el.hidden = true), 1600);
  }

  async function refresh() {
    const btn = $('#refresh'), label = btn.querySelector('.pow-label');
    if (btn.disabled) return;
    btn.disabled = true; btn.classList.add('loading'); label.textContent = 'Printing…';
    try {
      const j = await post('/api/refresh');
      if (!j.ok) throw new Error(j.error || 'refresh failed');
      await load();
      if (state.view !== 'feed') show(state.view, false);
      const failed = Object.values(j.sources || {}).filter((v) => !v.ok).length;
      if (j.added) { sfx('KA-POW!', `${j.added} new ${j.added === 1 ? 'story' : 'stories'}`); notifyNew(j); }
      else sfx('ZZZ…', failed ? `Nothing new, ${failed} source${failed > 1 ? 's' : ''} did not answer` : 'Nothing new yet');
    } catch (e) {
      if (e.locked) sfx('LOCKED', 'Enter the access key in More'); else
      sfx('OOF!', 'Refresh failed. Is the server running?');
    } finally {
      btn.disabled = false; btn.classList.remove('loading'); label.textContent = 'Refresh now';
    }
  }

  /* ---------- notifications (only while the app is open; see Telegram digest for closed-app alerts) ---------- */
  const KEY = 'sd-notify';
  const stored = () => lsGet(KEY) === '1';
  const canNotify = () => (NATIVE ? !!LN : 'Notification' in window);
  const granted = () => (NATIVE ? stored() : 'Notification' in window && Notification.permission === 'granted');
  const DAILY = [{ id: 701, hour: 7, minute: 5, title: 'Signal Daily: morning Top 5' }, { id: 702, hour: 19, minute: 5, title: 'Signal Daily: evening Top 5' }];
  async function scheduleDaily(on) {
    if (!LN) return;
    await LN.cancel({ notifications: DAILY.map((d) => ({ id: d.id })) }).catch(() => {});
    if (on) await LN.schedule({ notifications: DAILY.map((d) => ({ id: d.id, title: d.title, body: 'Your five stories are ready.', schedule: { on: { hour: d.hour, minute: d.minute }, allowWhileIdle: true }, extra: { go: 'digest' } })) });
  }
  // real push when the server has Firebase set up, otherwise local reminders at 7:05 and 19:05
  async function applyNative() {
    if (!NATIVE || !stored()) return;
    let cfg = {};
    try { cfg = (await getJson('/api/health')).config || {}; } catch { /* offline */ }
    if (cfg.push && PN) {
      await scheduleDaily(false);
      try { const p = await PN.requestPermissions(); if (p.receive === 'granted') await PN.register(); } catch { /* ignore */ }
    } else await scheduleDaily(true);
  }
  function syncBell() {
    const on = stored() && granted();
    $('#bell').setAttribute('aria-pressed', String(on));
    $('#notify').checked = on;
  }
  function notifyNew(j) {
    if (!stored() || !granted()) return;
    const first = j.addedItems?.[0];
    const body = first ? first.title + (j.added > 1 ? ` (+${j.added - 1} more)` : '') : `${j.added} new stories`;
    if (NATIVE) return LN?.schedule({ notifications: [{ id: 700, title: 'Signal Daily', body, schedule: { at: new Date(Date.now() + 400) } }] }).catch(() => {});
    const opts = { body, icon: '/icon-192.png', tag: 'signal-daily' };
    navigator.serviceWorker?.ready.then((r) => r.showNotification('Signal Daily', opts)).catch(() => safe(() => new Notification('Signal Daily', opts)));
  }
  async function setNotify(want) {
    if (!want) {
      lsSet(KEY, '0'); await scheduleDaily(false);
      const t = lsGet('sd-ptoken'); if (t) post('/api/push/unregister', { token: t }).catch(() => {});
      return syncBell();
    }
    if (NATIVE) {
      const r = await LN?.requestPermissions().catch(() => null);
      if (r?.display === 'granted') { lsSet(KEY, '1'); await applyNative(); sfx('ON!', 'Alerts are on'); }
      else { lsSet(KEY, '0'); sfx('BLOCKED', 'Allow notifications in Android settings'); }
      return syncBell();
    }
    if (!('Notification' in window)) { syncBell(); return sfx('NOPE', 'This browser has no notifications'); }
    const p = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();
    if (p === 'granted') { lsSet(KEY, '1'); sfx('ON!', 'You will get a ping for new stories'); }
    else { lsSet(KEY, '0'); sfx('BLOCKED', 'Allow notifications in your browser settings'); }
    syncBell();
  }

  let lastSeen = null;
  async function poll() {
    try {
      const j = await getJson('/api/feed');
      if (lastSeen && j.lastUpdated && j.lastUpdated !== lastSeen) {
        const known = new Set(state.items.map((i) => i.id));
        const fresh = (j.items || []).filter((i) => !known.has(i.id));
        Object.assign(state, { items: j.items, counts: j.counts, sources: j.sources || {}, lastUpdated: j.lastUpdated });
        renderAll();
        if (fresh.length) notifyNew({ added: fresh.length, addedItems: fresh.slice(0, 1) });
      }
      lastSeen = j.lastUpdated;
    } catch { /* offline */ }
  }

  /* ---------- pull to refresh (phones, feed only, at top of page) ---------- */
  (() => {
    const ptr = $('#ptr'), label = ptr.querySelector('span');
    let y0 = null, dy = 0;
    document.addEventListener('touchstart', (e) => { y0 = window.scrollY <= 0 && state.view === 'feed' && e.touches.length === 1 ? e.touches[0].clientY : null; dy = 0; }, { passive: true });
    document.addEventListener('touchmove', (e) => {
      if (y0 == null) return;
      dy = e.touches[0].clientY - y0;
      if (dy > 12 && window.scrollY <= 0) { ptr.classList.add('on'); ptr.classList.toggle('ready', dy > 90); label.textContent = dy > 90 ? 'Let go to refresh' : 'Pull to refresh'; }
      else ptr.classList.remove('on', 'ready');
    }, { passive: true });
    document.addEventListener('touchend', () => {
      const go = y0 != null && dy > 90;
      ptr.classList.remove('on', 'ready'); y0 = null; dy = 0;
      if (go) refresh();
    });
  })();

  /* ---------- wiring ---------- */
  $('#tabs').addEventListener('click', (e) => { const b = e.target.closest('[data-tab]'); if (!b) return; state.tab = b.dataset.tab; renderTabs(); renderFeed(); });
  $('#chips').addEventListener('click', (e) => {
    if (e.target.closest('[data-saved]')) state.savedOnly = !state.savedOnly;
    if (e.target.closest('[data-india]')) { state.india = !state.india; lsSet('sd-india', state.india ? '1' : '0'); }
    const l = e.target.closest('[data-label]'); if (l) state.label = state.label === l.dataset.label ? '' : l.dataset.label;
    const b = e.target.closest('[data-chip]');
    if (b) { state.q = state.q.toLowerCase() === b.dataset.chip.toLowerCase() ? '' : b.dataset.chip; $('#search').value = state.q; }
    renderChips(); renderFeed();
  });
  $('#search').addEventListener('input', (e) => { state.q = e.target.value.trim(); renderChips(); renderFeed(); });
  $('#refresh').addEventListener('click', refresh);
  $('#bell').addEventListener('click', () => setNotify(!($('#bell').getAttribute('aria-pressed') === 'true')));
  $('#notify').addEventListener('change', (e) => setNotify(e.target.checked));
  $('#cal-filters').addEventListener('click', (e) => { const b = e.target.closest('[data-cal]'); if (b) { state.calKind = b.dataset.cal; renderCalendar(); } });
  $('#digest-history').addEventListener('click', (e) => { const b = e.target.closest('[data-dg]'); if (b) renderDigest(b.dataset.dg); });
  $('#install').addEventListener('click', async (e) => {
    if (!e.target.closest('#do-install') || !deferred) return;
    deferred.prompt(); await deferred.userChoice.catch(() => {}); deferred = null; renderInstall();
  });
  $('#digest-send').addEventListener('click', async () => {
    const btn = $('#digest-send'); btn.disabled = true;
    try {
      const j = await post('/api/digest/send');
      if (!j.ok) throw new Error(j.error);
      const s = j.sent || {};
      const to = [s.telegram && 'Telegram', s.discord && 'Discord'].filter(Boolean);
      sfx(to.length ? 'SENT!' : 'BUILT!', to.length ? 'Sent to ' + to.join(' and ') : 'Not pushed anywhere. Set up Telegram or Discord in More');
      if (s.errors?.length) sfx('OOF!', s.errors[0]);
      state.digestId = null; await renderDigest();
    } catch (e) { sfx('OOF!', e.locked ? 'Enter the access key in More' : 'Could not build the digest'); }
    finally { btn.disabled = false; }
  });
  const toArt = (e) => {
    const t = e.target;
    if (t.tagName !== 'IMG' || !t.dataset.art) return;
    if (t.dataset.fell) return t.remove();
    t.dataset.fell = '1';
    t.src = t.dataset.art;
    t.closest('.art')?.classList.add('gen');
  };
  $('#feed').addEventListener('error', toArt, true);
  $('#jam-strip').addEventListener('error', toArt, true);
  $('#feed').addEventListener('click', (e) => {
    const t = e.target.closest('[data-hn]'); if (!t) return;
    e.preventDefault(); window.open(t.dataset.hn, '_blank', 'noopener');
  });

  /* ---------- save, share, read marks, price watch ---------- */
  const findItem = (id) => state.items.find((i) => i.id === id) || prefs.saved.find((i) => i.id === id);
  function toggleSave(id) {
    const it = findItem(id); if (!it) return;
    if (isSaved(id)) prefs.saved = prefs.saved.filter((x) => x.id !== id); else prefs.saved.unshift(it);
    savePrefs(); renderChips();
    if (state.savedOnly) return renderFeed();
    document.querySelectorAll(`[data-save="${CSS.escape(id)}"]`).forEach((b) => { const on = isSaved(id); b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); });
    sfx(isSaved(id) ? 'SAVED!' : 'REMOVED', '');
  }
  async function share(id) {
    const it = findItem(id); if (!it) return;
    try {
      if (navigator.share) return await navigator.share({ title: it.title, url: it.url });
      await navigator.clipboard.writeText(it.url); sfx('COPIED!', 'Link is on your clipboard');
    } catch { /* cancelled */ }
  }
  function ping(body) {
    if (!stored() || !granted()) return;
    if (NATIVE) return LN?.schedule({ notifications: [{ id: 710 + Math.floor(Math.random() * 80), title: 'Price watch', body, schedule: { at: new Date(Date.now() + 400) } }] }).catch(() => {});
    navigator.serviceWorker?.ready.then((r) => r.showNotification('Price watch', { body, icon: '/icon-192.png' })).catch(() => {});
  }
  function checkWatch() {
    if (!prefs.watch.length) return;
    const hits = state.items.filter((i) => !prefs.alerted.includes(i.id) && !muted(i) && watchHit(i));
    if (!hits.length) return;
    hits.forEach((i) => prefs.alerted.push(i.id)); savePrefs();
    hits.slice(0, 3).forEach((i) => ping(`${i.meta?.price ? i.meta.price + ': ' : ''}${i.title}`));
  }
  $('#feed').addEventListener('click', (e) => {
    const sv = e.target.closest('[data-save]'); if (sv) { e.preventDefault(); return toggleSave(sv.dataset.save); }
    const sh = e.target.closest('[data-share]'); if (sh) { e.preventDefault(); return share(sh.dataset.share); }
    const p = e.target.closest('.panel');
    if (p && !prefs.read.includes(p.dataset.id)) { prefs.read.push(p.dataset.id); savePrefs(); p.classList.add('read'); }
  });
  const addTo = (list, v) => { v = v.trim(); if (v && !prefs[list].includes(v)) prefs[list].push(v); };
  function renderPrefs() {
    $('#src-list').innerHTML = [...new Set(state.items.map((i) => i.source))].sort().map((s) => `<option value="${esc(s)}">`).join('');
    $('#mute-list').innerHTML = [...prefs.muteSources.map((v) => ['muteSources', v]), ...prefs.muteWords.map((v) => ['muteWords', v])]
      .map(([l, v]) => `<button class="chip on" type="button" data-unmute="${l}" data-v="${esc(v)}">${esc(v)} &times;</button>`).join('') || '<span class="muted-line">Nothing muted.</span>';
    $('#watch-list').innerHTML = prefs.watch.map((w, i) => `<button class="chip on" type="button" data-unwatch="${i}">${esc(w.term)}${w.max ? ' under ' + w.max : ''} &times;</button>`).join('') || '<span class="muted-line">Nothing watched.</span>';
    $('#key-in').value = lsGet('sd-key') || '';
  }
  $('#mute-add').addEventListener('click', () => {
    const v = $('#mute-in').value.trim(); if (!v) return;
    if (state.items.some((i) => i.source === v)) addTo('muteSources', v); else addTo('muteWords', v.toLowerCase());
    $('#mute-in').value = ''; savePrefs(); renderPrefs(); renderAll();
  });
  $('#mute-list').addEventListener('click', (e) => {
    const b = e.target.closest('[data-unmute]'); if (!b) return;
    prefs[b.dataset.unmute] = prefs[b.dataset.unmute].filter((x) => x !== b.dataset.v);
    savePrefs(); renderPrefs(); renderAll();
  });
  $('#watch-add').addEventListener('click', () => {
    const term = $('#w-term').value.trim(), max = parseFloat($('#w-max').value);
    if (!term) return;
    prefs.watch.push({ term, max: max > 0 ? max : 0 });
    $('#w-term').value = ''; $('#w-max').value = ''; savePrefs(); renderPrefs(); renderAll();
  });
  $('#watch-list').addEventListener('click', (e) => {
    const b = e.target.closest('[data-unwatch]'); if (!b) return;
    prefs.watch.splice(+b.dataset.unwatch, 1); savePrefs(); renderPrefs(); renderAll();
  });
  $('#key-save').addEventListener('click', () => { lsSet('sd-key', $('#key-in').value.trim()); sfx('SAVED!', 'Access key stored on this device'); });

  /* ---------- Android app: server address, back button, notification taps ---------- */
  function initNative() {
    const box = $('#server-card');
    box.hidden = !NATIVE;
    if (!NATIVE) return;
    const input = $('#server-url'), msg = $('#server-msg');
    input.value = savedServer;
    const say = (t, bad) => { msg.textContent = t; msg.style.color = bad ? 'var(--red)' : 'inherit'; };
    $('#server-save').addEventListener('click', async () => {
      let v = input.value.trim().replace(/\/+$/, '');
      if (v && !/^https?:\/\//i.test(v)) v = 'http://' + v;
      if (!v) return say('Enter the address of your Signal Daily server.', true);
      say('Checking…');
      try {
        const r = await fetch(v + '/api/health', { cache: 'no-store' });
        if (!r.ok) throw new Error(r.status);
        await r.json();
      } catch { return say('Could not reach that server. Check the address, that it is running, and that your phone can reach it.', true); }
      lsSet('sd-server', v); window.SD_API = v; input.value = v; say('Connected.');
      state.intro = true; await load(); renderMore();
    });
    if (!savedServer) { say('Enter your server address to start. Example: http://192.168.1.20:3000'); location.hash = 'more'; }
    const App = CAP.Plugins?.App;
    App?.addListener('backButton', () => { if (state.view !== 'feed') location.hash = 'feed'; else App.exitApp(); });
    PN?.addListener('registration', (t) => { lsSet('sd-ptoken', t.value); post('/api/push/register', { token: t.value }).catch(() => {}); });
    PN?.addListener('pushNotificationActionPerformed', (n) => { location.hash = n.notification?.data?.go || 'digest'; });
    PN?.addListener('pushNotificationReceived', (n) => { sfx('NEW!', n.body || n.title || ''); });
    if (stored()) applyNative();
    LN?.addListener('localNotificationActionPerformed', (e) => { location.hash = e.notification?.extra?.go || 'feed'; });
    App?.addListener('appStateChange', (st) => { if (st.isActive) { load(); } });
  }

  if (!NATIVE && 'serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
  initNative();
  syncBell();
  show(location.hash.slice(1), false);
  load().then(() => { lastSeen = state.lastUpdated; });
  setInterval(() => { renderHeader(); renderJams(); }, 60000);
  setInterval(poll, 5 * 60000);
  if (NATIVE) { const sub = $('#subscribe'); if (sub) sub.addEventListener('click', (e) => { e.preventDefault(); window.open(API() + '/api/calendar.ics', '_system'); }); }
})();
