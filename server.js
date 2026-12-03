'use strict';
console.log(`[boot] Node ${process.version}, PORT=${process.env.PORT || '(none, using 3000)'}, backup=${process.env.BACKUP_GITHUB_TOKEN ? 'set' : 'off'}, push=${process.env.FIREBASE_SERVICE_ACCOUNT ? 'set' : 'off'}`);
process.on('unhandledRejection', (e) => console.error('[unhandled]', e && e.message ? e.message : e));
const express = require('express');
const path = require('path');
const cron = require('node-cron');
const fs = require('fs');
const net = require('net');
const dns = require('dns').promises;
const crypto = require('crypto');
const { refresh, loadStore, countByCategory } = require('./services/aggregator');
const calendar = require('./services/calendar');
const digest = require('./services/digest');
const backup = require('./services/backup');
const push = require('./services/push');

const app = express();
const PORT = process.env.PORT || 3000;

app.disable('x-powered-by');
app.use(express.json());
// the Android app loads its pages locally and calls this server cross-origin
app.use((req, res, next) => {
  res.set({ 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET,POST,OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type, X-Key' });
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});

app.get('/api/feed', (req, res) => {
  const { lastUpdated, items, sources } = loadStore();
  res.set('Cache-Control', 'no-store');
  res.json({ lastUpdated, total: items.length, counts: countByCategory(items), sources, items });
});

// optional lock: set ACCESS_KEY and the write endpoints (refresh, digest send) need it; reading the news stays open
const ACCESS_KEY = process.env.ACCESS_KEY || '';
app.post('/api/*splat', (req, res, next) => {
  if (ACCESS_KEY && req.get('x-key') !== ACCESS_KEY) return res.status(401).json({ ok: false, error: 'locked' });
  next();
});
let lastRefreshAt = 0, refreshing = null;
app.post('/api/refresh', async (req, res) => {
  try {
    if (refreshing) { await refreshing; return res.json({ ok: true, added: 0, throttled: true }); }
    if (Date.now() - lastRefreshAt < 90 * 1000) return res.json({ ok: true, added: 0, throttled: true });
    refreshing = refresh();
    const r = await refreshing.finally(() => { refreshing = null; lastRefreshAt = Date.now(); });
    backup.saveSoon();
    res.json({ ok: true, ...r });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

/* ---------- image proxy: your browser never talks to third-party image hosts ---------- */
const IMG_DIR = path.join(__dirname, 'data', 'img');
const IMG_MAX = 4 * 1024 * 1024;
fs.mkdirSync(IMG_DIR, { recursive: true });
// prune cached images older than 14 days at startup
try {
  for (const f of fs.readdirSync(IMG_DIR)) {
    const fp = path.join(IMG_DIR, f);
    if (Date.now() - fs.statSync(fp).mtimeMs > 14 * 864e5) fs.unlinkSync(fp);
  }
} catch { /* ignore */ }

function isPrivateIp(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127);
  }
  const l = ip.toLowerCase();
  return l === '::1' || l === '::' || l.startsWith('fc') || l.startsWith('fd') || l.startsWith('fe80') || l.startsWith('::ffff:');
}

async function assertPublic(u) {
  if (!/^https?:$/.test(u.protocol)) throw new Error('bad protocol');
  const addrs = net.isIP(u.hostname) ? [{ address: u.hostname }] : await dns.lookup(u.hostname, { all: true });
  if (!addrs.length || addrs.some((a) => isPrivateIp(a.address))) throw new Error('blocked address');
}

async function downloadImage(url) {
  let cur = new URL(url);
  for (let hop = 0; hop < 4; hop++) {
    await assertPublic(cur);
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 10000);
    try {
      const res = await fetch(cur, {
        redirect: 'manual',
        signal: ctrl.signal,
        headers: { 'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) SignalDailyPWA/2.0', Accept: 'image/avif,image/webp,image/png,image/jpeg,image/*;q=0.8' },
      });
      if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
        cur = new URL(res.headers.get('location'), cur);
        continue;
      }
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const type = (res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
      if (!/^image\/(png|jpe?g|webp|gif|avif)$/.test(type)) throw new Error('not an image');
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length > IMG_MAX || buf.length < 200) throw new Error('bad size');
      return { buf, type };
    } finally {
      clearTimeout(timer);
    }
  }
  throw new Error('too many redirects');
}

app.get('/api/img', async (req, res) => {
  const url = String(req.query.u || '');
  // only images that belong to stories in our own feed are ever fetched
  if (!url || !loadStore().items.some((i) => i.image === url)) return res.sendStatus(404);
  const key = crypto.createHash('sha1').update(url).digest('hex');
  const file = path.join(IMG_DIR, key);
  try {
    let type, buf;
    if (fs.existsSync(file) && fs.existsSync(file + '.type')) {
      buf = fs.readFileSync(file);
      type = fs.readFileSync(file + '.type', 'utf8');
    } else {
      ({ buf, type } = await downloadImage(url));
      fs.writeFileSync(file, buf);
      fs.writeFileSync(file + '.type', type);
    }
    res.set({ 'Content-Type': type, 'Cache-Control': 'public, max-age=604800, immutable', 'X-Content-Type-Options': 'nosniff' });
    res.send(buf);
  } catch {
    res.sendStatus(404);
  }
});


/* ---------- generated comic cover: the guaranteed fallback when a story has no picture ---------- */
const ART = {
  'game-jams': { bg: '#ffd60a', icon: 'pad' },
  'gamedev-tools': { bg: '#19b8f0', icon: 'cube' },
  'ai-tech': { bg: '#ff4d8d', icon: 'chip' },
  'hardware-prices': { bg: '#ff6a1a', icon: 'ram' },
  'tech-channels': { bg: '#8a5cff', icon: 'play' },
};
const INK = '#14110f';
const ICONS = {
  chip: `<g stroke="${INK}" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"><g fill="none">${[-40, 0, 40].map((v) => `<path d="M${v} -60V-88M${v} 60V88M-60 ${v}H-88M60 ${v}H88"/>`).join('')}</g><rect x="-60" y="-60" width="120" height="120" rx="12" fill="#ff4d8d"/><rect x="-30" y="-30" width="60" height="60" rx="6" fill="#fffdf6"/><circle cx="0" cy="0" r="9" fill="${INK}"/></g>`,
  ram: `<g stroke="${INK}" stroke-width="6" stroke-linejoin="round"><rect x="-100" y="-38" width="200" height="76" rx="6" fill="#ff6a1a"/>${[-72, -28, 16, 60].map((x) => `<rect x="${x}" y="-22" width="30" height="30" rx="3" fill="#fffdf6"/>`).join('')}${Array.from({ length: 12 }, (_, i) => `<rect x="${-92 + i * 15.5}" y="38" width="9" height="16" fill="#ffd60a" stroke-width="3"/>`).join('')}</g>`,
  play: `<g stroke="${INK}" stroke-width="7" stroke-linejoin="round"><rect x="-96" y="-60" width="192" height="120" rx="26" fill="#e3262e"/><polygon points="-24,-36 44,0 -24,36" fill="#fffdf6"/></g>`,
  cube: `<g stroke="${INK}" stroke-width="7" stroke-linejoin="round"><polygon points="0,-72 62,-36 0,0 -62,-36" fill="#fffdf6"/><polygon points="-62,-36 0,0 0,72 -62,36" fill="#19b8f0"/><polygon points="0,0 62,-36 62,36 0,72" fill="#0e8fbf"/></g>`,
  pad: `<g stroke="${INK}" stroke-width="7" stroke-linejoin="round" stroke-linecap="round"><rect x="-92" y="-48" width="184" height="96" rx="46" fill="#e3262e"/><path d="M-60 0H-30M-45 -15V15" stroke-width="11"/><circle cx="42" cy="-14" r="12" fill="#ffd60a"/><circle cx="66" cy="10" r="12" fill="#fffdf6"/></g>`,
};

function hashStr(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), 16777619);
  return h >>> 0;
}

function artSvg(cat, seedText) {
  const a = ART[cat] || ART['ai-tech'];
  const h = hashStr(seedText);
  const spikes = 11 + (h % 5);
  const rot = (h >> 3) % 360;
  const dx = ((h >> 9) % 70) - 35;
  const pts = Array.from({ length: spikes * 2 }, (_, i) => {
    const ang = ((Math.PI * i) / spikes) + (rot * Math.PI) / 180;
    const r = i % 2 ? 112 : 168;
    return `${(320 + dx + r * Math.cos(ang)).toFixed(1)},${(180 + r * 0.82 * Math.sin(ang)).toFixed(1)}`;
  }).join(' ');
  const shadow = pts.split(' ').map((p) => { const [x, y] = p.split(','); return `${(+x + 9).toFixed(1)},${(+y + 9).toFixed(1)}`; }).join(' ');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 360" preserveAspectRatio="xMidYMid slice">
<defs><pattern id="d" width="14" height="14" patternUnits="userSpaceOnUse"><circle cx="7" cy="7" r="3.2" fill="${INK}" opacity=".2"/></pattern></defs>
<rect width="640" height="360" fill="${a.bg}"/><rect width="640" height="360" fill="url(#d)"/>
<polygon points="${shadow}" fill="${INK}"/><polygon points="${pts}" fill="#fffdf6" stroke="${INK}" stroke-width="7" stroke-linejoin="round"/>
<g transform="translate(${320 + dx} 180) rotate(${((h >> 5) % 9) - 4})">${ICONS[a.icon]}</g></svg>`;
}

app.get('/api/art', (req, res) => {
  const cat = ART[req.query.c] ? req.query.c : 'ai-tech';
  res.set({ 'Content-Type': 'image/svg+xml', 'Cache-Control': 'public, max-age=86400', 'X-Content-Type-Options': 'nosniff' });
  res.send(artSvg(cat, String(req.query.s || '').slice(0, 120)));
});


/* ---------- calendar, digest, health ---------- */
app.get('/api/calendar', (req, res) => {
  const { calendar: events, lastUpdated } = loadStore();
  res.set('Cache-Control', 'no-store');
  res.json({ lastUpdated, events: events || [] });
});

app.get('/api/calendar.ics', (req, res) => {
  res.set({ 'Content-Type': 'text/calendar; charset=utf-8', 'Content-Disposition': 'inline; filename="signal-daily.ics"', 'Cache-Control': 'no-store' });
  res.send(calendar.toIcs(loadStore().calendar || []));
});

app.get('/api/digest', (req, res) => {
  const all = digest.list();
  res.set('Cache-Control', 'no-store');
  res.json({ latest: all[0] || null, history: all.map(({ id, edition, generatedAt }) => ({ id, edition, generatedAt })), channels: digest.channels() });
});

app.get('/api/digest/:id', (req, res) => {
  const d = digest.get(String(req.params.id));
  d ? res.json(d) : res.sendStatus(404);
});

// build a fresh digest from the current feed and push it to Telegram / Discord when configured
app.post('/api/digest/send', async (req, res) => {
  try {
    const d = digest.createDigest(loadStore());
    const sent = await digest.deliver(d);
    const pushed = await push.sendDigest(d);
    if (pushed.errors.length) sent.errors.push(...pushed.errors);
    backup.saveSoon();
    res.json({ ok: true, digest: d, sent: { ...sent, push: pushed.sent }, channels: digest.channels() });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

// the Android app registers its Firebase token here so the server can push the Top 5
app.post('/api/push/register', (req, res) => {
  try { push.register(req.body?.token); backup.saveSoon(); res.json({ ok: true, enabled: push.enabled() }); }
  catch (e) { res.status(400).json({ ok: false, error: e.message }); }
});
app.post('/api/push/unregister', (req, res) => { try { push.drop(req.body?.token); backup.saveSoon(); } catch { /* ignore */ } res.json({ ok: true }); });
app.post('/api/push/test', async (req, res) => {
  const r = await push.send('Signal Daily', 'Test alert. Push notifications work.', { go: 'feed' });
  res.json({ ok: true, enabled: push.enabled(), ...r });
});

app.get('/api/health', (req, res) => {
  const { sources, lastUpdated } = loadStore();
  res.set('Cache-Control', 'no-store');
  res.json({
    lastUpdated,
    sources: sources || {},
    config: { ...digest.channels(), aiSummaries: !!process.env.ANTHROPIC_API_KEY, locked: !!ACCESS_KEY, githubToken: !!process.env.GITHUB_TOKEN, push: push.enabled(), pushDevices: push.count(), backup: backup.enabled(), backupError: backup.status().error },
  });
});

async function scheduledRun() {
  const r = await refresh();
  const d = digest.createDigest(loadStore());
  const sent = await digest.deliver(d);
  const pushed = await push.sendDigest(d);
  if (pushed.sent || pushed.failed) console.log(`[scheduled] push: ${pushed.sent} sent, ${pushed.failed} failed`, pushed.errors.join('; '));
  backup.saveSoon(5000);
  console.log(`[scheduled] +${r.added} new, ${r.total} total, digest ${d.id}`, sent.telegram || sent.discord ? `sent (${[sent.telegram && 'telegram', sent.discord && 'discord'].filter(Boolean).join(', ')})` : 'not pushed (no Telegram/Discord configured)', sent.errors.join('; '));
}

app.use(
  express.static(path.join(__dirname, 'public'), {
    setHeaders(res, p) {
      if (p.endsWith('sw.js')) res.set('Cache-Control', 'no-cache');
    },
  })
);

// 07:00 and 19:00 daily (server local time): refresh, build the digest, push it
cron.schedule('0 7,19 * * *', () => {
  scheduledRun().catch((e) => console.error('[scheduled] failed', e.message));
});

app.listen(PORT, '0.0.0.0', async () => {
  console.log(`Signal Daily running -> http://localhost:${PORT}`);
  const rs = await backup.restore();
  if (rs.enabled) console.log('[backup] restored:', rs.restored.join(', ') || 'nothing (no backup yet or local data present)');
  if (!loadStore().items.length) {
    console.log('[startup] feed empty, fetching...');
    try {
      const r = await refresh();
      console.log(`[startup] ${r.total} items`, r.counts);
      digest.createDigest(loadStore());
      backup.saveSoon();
      Object.entries(r.sources).forEach(([k, v]) => console.log(`  ${v.ok ? 'ok  ' : 'FAIL'} ${k}`, v.ok ? v.count : v.error));
    } catch (e) {
      console.error('[startup] failed', e.message);
    }
  }
});
