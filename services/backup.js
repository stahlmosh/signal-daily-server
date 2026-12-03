// Optional backup of data/ to a private GitHub repo, so free hosts that wipe the disk on restart lose nothing.
// Needs BACKUP_GITHUB_TOKEN (fine-grained token, Contents: read and write on that one repo) and BACKUP_GITHUB_REPO ("owner/name").
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DIR = path.join(__dirname, '..', 'data');
const FILES = ['feed.json', 'digests.json', 'push.json', 'calendar.custom.json'];
const TOKEN = process.env.BACKUP_GITHUB_TOKEN || '';
const REPO = process.env.BACKUP_GITHUB_REPO || '';
const BRANCH = process.env.BACKUP_BRANCH || '';
const enabled = () => !!(TOKEN && /^[\w.-]+\/[\w.-]+$/.test(REPO));
const shas = {};
const hashes = {};
let timer = null;
let lastError = '';

async function gh(method, file, { body, raw } = {}) {
  const q = BRANCH ? `?ref=${encodeURIComponent(BRANCH)}` : '';
  const r = await fetch(`https://api.github.com/repos/${REPO}/contents/backup/${file}${q}`, {
    method,
    headers: {
      authorization: `Bearer ${TOKEN}`,
      accept: raw ? 'application/vnd.github.raw+json' : 'application/vnd.github+json',
      'user-agent': 'signal-daily-backup',
      'x-github-api-version': '2022-11-28',
      ...(body ? { 'content-type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(30000),
  });
  return r;
}

async function restore() {
  if (!enabled()) return { enabled: false };
  const restored = [];
  fs.mkdirSync(DIR, { recursive: true });
  for (const f of FILES) {
    const local = path.join(DIR, f);
    try {
      const meta = await gh('GET', f);
      if (meta.status === 404) continue;
      if (!meta.ok) throw new Error(`HTTP ${meta.status}`);
      const j = await meta.json();
      shas[f] = j.sha;
      if (fs.existsSync(local) && fs.statSync(local).size > 2) continue; // never overwrite newer local data
      const raw = await gh('GET', f, { raw: true });
      if (!raw.ok) throw new Error(`HTTP ${raw.status}`);
      const text = await raw.text();
      JSON.parse(text);
      fs.writeFileSync(local, text);
      hashes[f] = crypto.createHash('md5').update(text).digest('hex');
      restored.push(f);
    } catch (e) { lastError = `restore ${f}: ${e.message}`; console.warn('[backup]', lastError); }
  }
  return { enabled: true, restored };
}

async function put(f, text, retry = true) {
  const r = await gh('PUT', f, { body: { message: `backup ${f} ${new Date().toISOString()}`, content: Buffer.from(text).toString('base64'), ...(shas[f] ? { sha: shas[f] } : {}), ...(BRANCH ? { branch: BRANCH } : {}) } });
  if ((r.status === 409 || r.status === 422) && retry) {
    const m = await gh('GET', f);
    if (m.ok) { shas[f] = (await m.json()).sha; return put(f, text, false); }
  }
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  shas[f] = (await r.json()).content?.sha;
}

async function save() {
  if (!enabled()) return;
  for (const f of FILES) {
    try {
      const local = path.join(DIR, f);
      if (!fs.existsSync(local)) continue;
      const text = fs.readFileSync(local, 'utf8');
      const h = crypto.createHash('md5').update(text).digest('hex');
      if (hashes[f] === h || text.trim().length < 3) continue;
      await put(f, text);
      hashes[f] = h;
      lastError = '';
    } catch (e) { lastError = `save ${f}: ${e.message}`; console.warn('[backup]', lastError); }
  }
}

// wait a bit so a burst of changes becomes a single commit
function saveSoon(ms = 20000) {
  if (!enabled()) return;
  clearTimeout(timer);
  timer = setTimeout(() => save().catch(() => {}), ms);
}

module.exports = { enabled, restore, save, saveSoon, status: () => ({ enabled: enabled(), error: lastError }) };
