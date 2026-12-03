// Run on a computer with normal internet:  npm run check
// Tests every news source for real and writes source-report.txt. Send that file to whoever is fixing the app.
const fs = require('fs');
const { FETCHERS } = require('../services/aggregator');

const PROBES = [
  ['Reddit JSON', 'https://www.reddit.com/r/buildapcsales/new.json?limit=3'],
  ['Reddit RSS', 'https://www.reddit.com/r/buildapcsales/new/.rss'],
  ['Hacker News API', 'https://hacker-news.firebaseio.com/v0/topstories.json'],
  ['itch.io', 'https://itch.io/jams/in-progress'],
  ['YouTube feed', 'https://www.youtube.com/feeds/videos.xml?channel_id=UCXuqSBlHAE6Xw-yeJA0Tunw'],
  ['GitHub API', 'https://api.github.com/repos/godotengine/godot/releases?per_page=1'],
  ['Blender milestones', 'https://projects.blender.org/api/v1/repos/blender/blender/milestones?state=open&limit=1'],
  ['Gadgets 360 RSS', 'https://www.gadgets360.com/rss/news'],
];

const withTimeout = (p, ms) => Promise.race([p, new Promise((_, r) => setTimeout(() => r(new Error('timed out after ' + ms / 1000 + 's')), ms))]);
const out = [];
const log = (l = '') => { console.log(l); out.push(l); };

(async () => {
  log(`Signal Daily source check, ${new Date().toISOString()}, Node ${process.version}`);
  log('\n== Direct reachability ==');
  for (const [name, url] of PROBES) {
    const t0 = Date.now();
    try {
      const r = await withTimeout(fetch(url, { headers: { 'user-agent': 'SignalDaily/1.0 (personal news reader)' } }), 15000);
      log(`${r.ok ? 'OK  ' : 'FAIL'} ${name}: HTTP ${r.status} in ${Date.now() - t0} ms`);
    } catch (e) { log(`FAIL ${name}: ${e.message}`); }
  }
  log('\n== Sources ==');
  let bad = 0;
  for (const [name, fn] of FETCHERS) {
    const t0 = Date.now();
    try {
      const items = await withTimeout(fn({ items: [], sources: {}, channelIds: {} }), 120000);
      const partial = items.partial || [];
      log(`${items.length ? 'OK  ' : 'EMPTY'} ${name}: ${items.length} stories in ${Date.now() - t0} ms`);
      items.slice(0, 2).forEach((i) => log(`       e.g. ${String(i.title).slice(0, 90)}`));
      partial.forEach((x) => log(`       skipped: ${x}`));
      if (!items.length) bad++;
    } catch (e) { bad++; log(`FAIL ${name}: ${e.message}`); }
  }
  log(`\n${bad ? bad + ' source group(s) returned nothing or failed.' : 'Every source group returned stories.'}`);
  fs.writeFileSync('source-report.txt', out.join('\n') + '\n');
  console.log('\nSaved source-report.txt');
  process.exit(0);
})();
