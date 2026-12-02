'use strict';
const fs = require('fs');
const path = require('path');

const SEED_FILE = path.join(__dirname, '..', 'calendar.seed.json');
const CUSTOM_FILE = path.join(__dirname, '..', 'data', 'calendar.custom.json');
const DAY = 864e5;

const MONTHS = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, sept: 8, oct: 9, nov: 10, dec: 11 };
const MONTH_RE = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
const DATE_RE = new RegExp(`\\b${MONTH_RE}\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s+(20\\d\\d))?\\b`, 'i');
const LAUNCH_VERB = /\b(launch(es|ed|ing)?|unveil(s|ed|ing)?|announc(e|es|ed|ing)|releas(e|es|ed|ing)|ship(s|ping)?|debut(s)?|go(es)? on sale|pre-?orders?|arriv(e|es|ing)|event|keynote|goes live|available)\b/i;

const iso = (d) => new Date(d).toISOString().slice(0, 10);
const startOfToday = () => { const d = new Date(); d.setUTCHours(0, 0, 0, 0); return d.getTime(); };

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

function normEvent(e, defaults = {}) {
  if (!e || !e.date || !e.title) return null;
  const date = String(e.date).slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const end = e.end && /^\d{4}-\d{2}-\d{2}$/.test(String(e.end).slice(0, 10)) ? String(e.end).slice(0, 10) : date;
  return { kind: 'event', ...defaults, ...e, date, end: end < date ? date : end, title: String(e.title).slice(0, 140) };
}

// "Jan 6" / "January 6, 2027" → nearest upcoming date (UTC midnight); null when out of range
function parseMentionedDate(text, now) {
  const m = text.match(DATE_RE);
  if (!m) return null;
  const mon = MONTHS[m[1].toLowerCase().slice(0, 4).replace(/\.$/, '')] ?? MONTHS[m[1].toLowerCase().slice(0, 3)];
  const day = +m[2];
  if (mon === undefined || day < 1 || day > 31) return null;
  let year = m[3] ? +m[3] : new Date(now).getUTCFullYear();
  let t = Date.UTC(year, mon, day);
  if (!m[3] && t < now - DAY) t = Date.UTC(year + 1, mon, day);
  if (t < now - DAY || t > now + 150 * DAY) return null;
  return t;
}

async function blenderMilestones(util, now) {
  const list = await util.fetchJson('https://projects.blender.org/api/v1/repos/blender/blender/milestones?state=open&limit=20');
  return list
    .filter((m) => m.due_on && /^\d+\.\d+/.test(m.title) && new Date(m.due_on).getTime() >= now - DAY)
    .map((m) => ({ date: iso(m.due_on), title: `Blender ${m.title} due`, kind: 'software', source: 'Blender', url: 'https://projects.blender.org/blender/blender/milestones', note: 'Planned date from the Blender milestone tracker; slips happen.' }));
}

async function godotMilestones(util, now) {
  const list = await util.fetchJson('https://api.github.com/repos/godotengine/godot/milestones?state=open&sort=due_on&direction=asc&per_page=10', process.env.GITHUB_TOKEN ? { Authorization: `Bearer ${process.env.GITHUB_TOKEN}` } : {});
  return list
    .filter((m) => m.due_on && /^\d+\.\d+/.test(m.title) && new Date(m.due_on).getTime() >= now - DAY)
    .map((m) => ({ date: iso(m.due_on), title: `Godot ${m.title} target`, kind: 'software', source: 'Godot', url: m.html_url.replace('/issues?', '/milestone/').split('?')[0], note: 'Target date from the Godot milestone; not a promise.' }));
}

function jamEvents(items, now) {
  const out = [];
  for (const j of items.filter((i) => i.category === 'game-jams')) {
    const m = j.meta || {};
    const n = (m.participants || 0).toLocaleString('en-US');
    if (m.start && new Date(m.start).getTime() > now) out.push({ date: iso(m.start), title: `${j.title} starts`, kind: 'jam', source: 'itch.io', url: j.url, note: `${n} joined so far` });
    if (m.end && new Date(m.end).getTime() >= now && new Date(m.end).getTime() < now + 14 * DAY) out.push({ date: iso(m.end), title: `${j.title} ends`, kind: 'jam', source: 'itch.io', url: j.url, note: `Submission deadline. ${n} joined` });
  }
  return out;
}

// launch dates that news items state outright ("... launches on Jan 14"). Labelled Reported so nobody mistakes them for confirmed.
function reportedLaunches(items, now) {
  const out = [];
  const seen = new Set();
  for (const i of items.filter((x) => x.category === 'ai-tech' && !/video|review/i.test(x.title))) {
    if (/\?/.test(i.title)) continue;
    const hay = `${i.title}. ${i.summary || ''}`;
    const sentence = hay.split(/(?<=[.!])\s+/).find((s) => DATE_RE.test(s) && LAUNCH_VERB.test(s));
    if (!sentence) continue;
    const t = parseMentionedDate(sentence, now);
    if (!t) continue;
    const key = `${iso(t)}|${i.title.toLowerCase().slice(0, 30)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ date: iso(t), title: i.title, kind: 'reported', source: i.source, url: i.url, region: i.meta?.region, note: 'Date as reported by the outlet' });
    if (out.length >= 12) break;
  }
  return out;
}

async function buildCalendar(items, util) {
  const now = Date.now();
  const partial = [];
  const events = [];
  const seed = readJson(SEED_FILE, { events: [] }).events || [];
  const custom = readJson(CUSTOM_FILE, { events: [] }).events || [];
  events.push(...seed.map((e) => normEvent(e, { verified: true })), ...custom.map((e) => normEvent(e, { custom: true })));

  for (const [name, fn] of [['Blender milestones', blenderMilestones], ['Godot milestones', godotMilestones]]) {
    try {
      events.push(...(await fn(util, now)).map((e) => normEvent(e)));
    } catch (e) {
      partial.push(`${name}: ${e.message}`);
    }
  }
  events.push(...jamEvents(items, now).map((e) => normEvent(e)));
  events.push(...reportedLaunches(items, now).map((e) => normEvent(e)));

  const today = iso(startOfToday());
  const out = events
    .filter(Boolean)
    .filter((e) => e.end >= today)
    .sort((a, b) => a.date.localeCompare(b.date) || a.title.localeCompare(b.title))
    .map((e, i) => ({ id: `${e.date}-${i}`, ...e }));
  out.partial = partial;
  return out;
}

/* ---------- iCalendar export so phones can subscribe ---------- */
const esc = (s = '') => String(s).replace(/\\/g, '\\\\').replace(/;/g, '\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
const ymd = (d) => d.replace(/-/g, '');
function fold(line) {
  const out = [];
  while (line.length > 74) { out.push(line.slice(0, 74)); line = ' ' + line.slice(74); }
  out.push(line);
  return out.join('\r\n');
}

function toIcs(events) {
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Signal Daily//Release calendar//EN', 'CALSCALE:GREGORIAN', 'X-WR-CALNAME:Signal Daily releases'];
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
  for (const e of events) {
    const endExclusive = iso(new Date(e.end + 'T00:00:00Z').getTime() + DAY);
    lines.push('BEGIN:VEVENT', `UID:${e.id}-${ymd(e.date)}@signal-daily`, `DTSTAMP:${stamp}`, `DTSTART;VALUE=DATE:${ymd(e.date)}`, `DTEND;VALUE=DATE:${ymd(endExclusive)}`);
    lines.push(fold(`SUMMARY:${esc(e.title)}`));
    const desc = [e.where, e.note, e.kind === 'reported' ? 'Reported date, not confirmed' : '', e.source ? `Source: ${e.source}` : ''].filter(Boolean).join(' | ');
    if (desc) lines.push(fold(`DESCRIPTION:${esc(desc)}`));
    if (e.url) lines.push(fold(`URL:${e.url}`));
    lines.push('END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return lines.join('\r\n') + '\r\n';
}

module.exports = { buildCalendar, toIcs, _t: { parseMentionedDate, reportedLaunches } };
