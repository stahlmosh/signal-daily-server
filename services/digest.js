'use strict';
const fs = require('fs');
const path = require('path');

const FILE = path.join(__dirname, '..', 'data', 'digests.json');
const KEEP = 14;
const ORDER = ['ai-tech', 'tech-channels', 'gamedev-tools', 'hardware-prices'];
const esc = (s = '') => String(s).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));

function load() {
  try {
    const j = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    return Array.isArray(j.digests) ? j.digests : [];
  } catch {
    return [];
  }
}
function save(digests) {
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  fs.writeFileSync(FILE, JSON.stringify({ digests }, null, 2));
}

function why(i) {
  const m = i.meta || {};
  if (m.coverage > 1) return `Covered by ${m.coverage} outlets`;
  if (m.hot) return 'Beating the channel\'s usual views';
  if (m.price) return `${m.price}${m.retailer ? ' at ' + m.retailer : ''}${m.region === 'IN' ? ' (India)' : ''}`;
  if (m.score) return `${m.score.toLocaleString('en-US')} ${m.subreddit ? 'upvotes on r/' + m.subreddit : 'points on Hacker News'}`;
  if (m.label) return m.label;
  return '';
}

// Five stories: the best of each section first, then the next-best overall. Fresh only (36h).
function pick(items, n = 5) {
  const fresh = items
    .filter((i) => i.category !== 'game-jams' && Date.now() - new Date(i.publishedAt).getTime() < 36 * 36e5)
    .sort((a, b) => (b.heat || 0) - (a.heat || 0));
  const chosen = [];
  const perCat = {};
  for (const cat of [...ORDER].sort((a, b) => (fresh.find((i) => i.category === b)?.heat || 0) - (fresh.find((i) => i.category === a)?.heat || 0))) {
    const top = fresh.find((i) => i.category === cat);
    if (top && chosen.length < n) { chosen.push(top); perCat[cat] = 1; }
  }
  for (const i of fresh) {
    if (chosen.length >= n) break;
    if (chosen.includes(i) || (perCat[i.category] || 0) >= 2) continue;
    chosen.push(i);
    perCat[i.category] = (perCat[i.category] || 0) + 1;
  }
  return chosen.sort((a, b) => (b.heat || 0) - (a.heat || 0));
}

function buildDigest(store, now = new Date()) {
  const am = now.getHours() < 12;
  const day = now.toISOString().slice(0, 10);
  const today = day;
  const upNext = (store.calendar || []).filter((e) => e.end >= today).slice(0, 3).map(({ id, date, end, title, kind, url }) => ({ id, date, end, title, kind, url }));
  return {
    id: `${day}-${am ? 'am' : 'pm'}`,
    edition: am ? 'Morning' : 'Evening',
    generatedAt: now.toISOString(),
    items: pick(store.items).map((i) => ({ id: i.id, title: i.title, url: i.url, category: i.category, source: i.source, image: i.image || null, summary: i.summary || '', why: why(i), region: i.meta?.region || null })),
    upNext,
  };
}

function createDigest(store) {
  const d = buildDigest(store);
  const all = load().filter((x) => x.id !== d.id);
  all.unshift(d);
  save(all.slice(0, KEEP));
  return d;
}

const list = () => load();
const get = (id) => load().find((d) => d.id === id) || null;

function asText(d, html = true) {
  const b = (s) => (html ? `<b>${esc(s)}</b>` : `**${s}**`);
  const link = (t, u) => (html ? `<a href="${esc(u)}">${esc(t)}</a>` : `[${t}](${u})`);
  const head = `${b(`Signal Daily: ${d.edition} edition`)}`;
  const body = d.items.map((i, k) => `${k + 1}. ${link(i.title, i.url)}${i.why ? `\n   ${html ? esc(i.why) : i.why}` : ''}`).join('\n\n');
  const next = d.upNext.length ? `\n\n${b('Coming up')}\n` + d.upNext.map((e) => `• ${e.date}: ${link(e.title, e.url || '#')}`).join('\n') : '';
  return `${head}\n\n${body}${next}`;
}

async function deliver(d) {
  const sent = { telegram: false, discord: false, errors: [] };
  const post = async (url, body) => {
    const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
  };
  if (process.env.TELEGRAM_BOT_TOKEN && process.env.TELEGRAM_CHAT_ID) {
    try {
      await post(`https://api.telegram.org/bot${process.env.TELEGRAM_BOT_TOKEN}/sendMessage`, { chat_id: process.env.TELEGRAM_CHAT_ID, text: asText(d, true), parse_mode: 'HTML', disable_web_page_preview: true });
      sent.telegram = true;
    } catch (e) { sent.errors.push(`Telegram: ${e.message}`); }
  }
  if (process.env.DISCORD_WEBHOOK_URL) {
    try {
      await post(process.env.DISCORD_WEBHOOK_URL, { content: asText(d, false).slice(0, 1900) });
      sent.discord = true;
    } catch (e) { sent.errors.push(`Discord: ${e.message}`); }
  }
  return sent;
}

const channels = () => ({ telegram: !!(process.env.TELEGRAM_BOT_TOKEN && process.env.TELEGRAM_CHAT_ID), discord: !!process.env.DISCORD_WEBHOOK_URL });

module.exports = { createDigest, buildDigest, list, get, deliver, channels, asText, pick };
