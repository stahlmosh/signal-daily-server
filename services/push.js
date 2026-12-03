// Real phone notifications through Firebase Cloud Messaging (HTTP v1). No dependencies: the service-account login is signed with Node's crypto.
// Needs FIREBASE_SERVICE_ACCOUNT (the downloaded JSON key, pasted as-is or base64 encoded).
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const FILE = path.join(__dirname, '..', 'data', 'push.json');

function creds() {
  const raw = (process.env.FIREBASE_SERVICE_ACCOUNT || '').trim();
  if (!raw) return null;
  try {
    const j = JSON.parse(raw.startsWith('{') ? raw : Buffer.from(raw, 'base64').toString('utf8'));
    return j.client_email && j.private_key && j.project_id ? j : null;
  } catch { return null; }
}
const enabled = () => !!creds();
const load = () => { try { return JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { return { tokens: [] }; } };
const save = (d) => { fs.mkdirSync(path.dirname(FILE), { recursive: true }); fs.writeFileSync(FILE, JSON.stringify(d)); };
const count = () => load().tokens.length;

function register(token) {
  if (typeof token !== 'string' || token.length < 20 || token.length > 4096) throw new Error('bad token');
  const d = load();
  if (!d.tokens.some((t) => t.token === token)) { d.tokens.push({ token, added: new Date().toISOString() }); d.tokens = d.tokens.slice(-20); save(d); }
}
function drop(token) { const d = load(); d.tokens = d.tokens.filter((t) => t.token !== token); save(d); }

const b64u = (b) => Buffer.from(b).toString('base64url');
let cached = { token: '', exp: 0 };
async function accessToken() {
  if (cached.token && Date.now() < cached.exp - 60000) return cached.token;
  const c = creds();
  const now = Math.floor(Date.now() / 1000);
  const head = b64u(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claim = b64u(JSON.stringify({ iss: c.client_email, scope: 'https://www.googleapis.com/auth/firebase.messaging', aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600 }));
  const sig = crypto.createSign('RSA-SHA256').update(`${head}.${claim}`).sign(c.private_key).toString('base64url');
  const r = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${head}.${claim}.${sig}` }),
    signal: AbortSignal.timeout(20000),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.access_token) throw new Error(`Google login failed: ${j.error_description || j.error || r.status}`);
  cached = { token: j.access_token, exp: Date.now() + (j.expires_in || 3600) * 1000 };
  return cached.token;
}

// returns { sent, failed, removed, errors }
async function send(title, body, data = {}) {
  const out = { sent: 0, failed: 0, removed: 0, errors: [] };
  const c = creds();
  if (!c) return out;
  const tokens = load().tokens;
  if (!tokens.length) return out;
  let at;
  try { at = await accessToken(); } catch (e) { out.errors.push(e.message); out.failed = tokens.length; return out; }
  for (const { token } of tokens) {
    try {
      const r = await fetch(`https://fcm.googleapis.com/v1/projects/${c.project_id}/messages:send`, {
        method: 'POST',
        headers: { authorization: `Bearer ${at}`, 'content-type': 'application/json' },
        body: JSON.stringify({ message: { token, notification: { title, body }, data: Object.fromEntries(Object.entries(data).map(([k, v]) => [k, String(v)])), android: { priority: 'HIGH' } } }),
        signal: AbortSignal.timeout(20000),
      });
      if (r.ok) { out.sent++; continue; }
      const j = await r.json().catch(() => ({}));
      const code = j.error?.details?.find((d) => d.errorCode)?.errorCode || j.error?.status || r.status;
      if (code === 'UNREGISTERED' || code === 404) { drop(token); out.removed++; } else { out.failed++; out.errors.push(String(j.error?.message || code).slice(0, 120)); }
    } catch (e) { out.failed++; out.errors.push(e.message); }
  }
  return out;
}

function sendDigest(d) {
  const titles = (d.items || []).map((i) => i.title);
  const body = titles.slice(0, 3).join(' | ').slice(0, 170) + (titles.length > 3 ? ` (+${titles.length - 3} more)` : '');
  return send(`Signal Daily: ${d.edition} Top 5`, body, { go: 'digest' });
}

module.exports = { enabled, count, register, drop, send, sendDigest };
