import fs from 'node:fs';
import path from 'node:path';

const BASE = 'https://www.drawnames.in';
const OUT_DIR = 'C:/Users/shelidus.r/AppData/Local/Temp/opencode/dn-assets';
const pages = ['/', '/secret-santa-generator', '/new-celebration', '/retrieve', '/retrieve-last-year', '/my-wish-lists', '/my-wish-lists/create', '/how-to-draw-names', '/faq', '/secret-santa-organiser', '/online-secret-santa', '/gift-finder', '/account/sign-in', '/secret-santa', '/holiday-calendar', '/friend/my-friends', '/press'];
fs.mkdirSync(OUT_DIR, { recursive: true });

const assetUrls = new Set();
const pageInfo = {};
for (const p of pages) {
  try {
    const res = await fetch(BASE + p, { redirect: 'follow' });
    const html = await res.text();
    const title = (html.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || null;
    const scripts = [...html.matchAll(/<script[^>]+src="([^"]+)"/g)].map(m => m[1]);
    const preloads = [...html.matchAll(/<link[^>]+rel="modulepreload"[^>]+href="([^"]+)"/g)].map(m => m[1]);
    const styles = [...html.matchAll(/<link[^>]+rel="stylesheet"[^>]+href="([^"]+)"/g)].map(m => m[1]);
    const js = [...scripts, ...preloads].filter(u => /\.js(\?|$)/.test(u));
    const abs = js.map(u => u.startsWith('http') ? u : BASE + (u.startsWith('/') ? '' : '/') + u).filter(u => u.startsWith('https://staticap-cdn.drawnames.com/') || u.startsWith(BASE));
    abs.forEach(u => assetUrls.add(u));
    const inlineConfig = /var modelConfig = JSON\.parse\('([\s\S]*?)'\);/i.test(html);
    pageInfo[p] = { status: res.status, finalUrl: res.url.replace(BASE, ''), title: (title || '').replace(/\s+/g, ' ').trim().slice(0, 120), jsCount: abs.length, styles: styles.length, inlineConfig };
  } catch (e) { pageInfo[p] = { error: String(e).slice(0, 160) }; }
}

const files = [];
for (const u of assetUrls) {
  try {
    const name = new URL(u).pathname.split('/').pop().replace(/[^A-Za-z0-9._-]/g, '_');
    const dest = path.join(OUT_DIR, name);
    if (!fs.existsSync(dest)) {
      const res = await fetch(u);
      if (!res.ok) continue;
      const buf = Buffer.from(await res.arrayBuffer());
      fs.writeFileSync(dest, buf);
    }
    files.push({ url: u, file: dest, bytes: fs.statSync(dest).size });
  } catch (e) { files.push({ url: u, error: String(e).slice(0, 100) }); }
}

const endpointSet = new Set();
const routeSet = new Set();
const keywordHits = {};
const keywords = ['drawMembers', 'publicTimecode', 'publicOrganiserId', 'lottery/', 'Lottery/', 'api/account', 'api/wishlist', 'wishlist', 'WishList', 'secret-santa', 'drawnames.in', 'signalr', 'hub', 'invitationType', 'excludesType', 'drawNames', 'draw-names', 'performDraw', 'assign', 'recipient'];
for (const f of files) {
  if (!f.file) continue;
  const txt = fs.readFileSync(f.file, 'utf8');
  const endpointRx = /["'`]((?:\/|https?:\/\/[^"'`]*?)(?:api|Lottery|lottery|Account|account|Group|group|WishList|wishlist|Invitation|invitation|Retrieve|retrieve|Friend|friend|Gift|gift|Redirect|secret-santa|my-wish-lists|new-celebration|holiday-calendar|online-secret-santa|how-to-draw-names|faq|press)[A-Za-z0-9_?&={}\/.:\\-]*)["'`]/g;
  for (const m of txt.matchAll(endpointRx)) {
    const s = m[1].replace(/\\u002F/g, '/').replace(/\\\//g, '/');
    if (s.length >= 4 && s.length <= 160) endpointSet.add(s);
  }
  for (const m of txt.matchAll(/(?:path|to|href)\s*:\s*["'](\/[A-Za-z0-9_?&={}\/.:\\-]{2,90})["']/g)) routeSet.add(m[1]);
  for (const kw of keywords) if (txt.includes(kw)) keywordHits[kw] = (keywordHits[kw] || 0) + 1;
}

const summary = {
  scannedAt: new Date().toISOString(),
  pageInfo,
  assetCount: files.length,
  assetBytesTotal: files.reduce((a, b) => a + (b.bytes || 0), 0),
  fileHits: keywordHits,
  endpoints: [...endpointSet].sort(),
  routes: [...routeSet].sort().slice(0, 150),
  files: files.map(f => ({ url: f.url, bytes: f.bytes }))
};
fs.writeFileSync('research/bundle_scan_summary.json', JSON.stringify(summary, null, 2));
console.log(JSON.stringify({ pages: Object.keys(pageInfo).length, assets: files.length, bytes: summary.assetBytesTotal, endpoints: summary.endpoints.length, routes: summary.routes.length, fileHits: keywordHits }, null, 2));
console.log('ENDPOINTS', summary.endpoints.slice(0, 200).join('\n'));
console.log('ROUTES', summary.routes.slice(0, 100).join(' '));
