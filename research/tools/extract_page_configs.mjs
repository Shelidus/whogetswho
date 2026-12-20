import fs from 'node:fs';
const BASE = 'https://www.drawnames.in';
const pages = process.argv.slice(2).length ? process.argv.slice(2) : [
  '/', '/secret-santa-generator', '/new-celebration', '/retrieve', '/retrieve-last-year', '/my-wish-lists', '/my-wish-lists/create',
  '/how-to-draw-names', '/faq', '/secret-santa-organiser', '/online-secret-santa', '/gift-finder', '/account/sign-in', '/account/create',
  '/secret-santa', '/holiday-calendar', '/press', '/privacy-and-terms-of-service', '/group', '/my-friends'
];
const out = {};
for (const p of pages) {
  try {
    const res = await fetch(BASE + p, { redirect: 'manual' });
    const loc = res.headers.get('location');
    const html = await res.text();
    const title = (html.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || null;
    const m = html.match(/var modelConfig = JSON\.parse\('([\s\S]*?)'\);/);
    let cfg = null, parseErr = null;
    if (m) {
      try {
        const raw = m[1].replace(/\\"/g, '"').replace(/\\\\/g, '\\');
        cfg = JSON.parse(raw);
      } catch (e) { parseErr = String(e).slice(0, 120); }
    }
    if (!cfg) {
      // try looking for window.__NUXT__ or data config hints
      const alt = html.match(/modelConfig\s*=\s*(\{[\s\S]{0,200})/);
      out[p] = { status: res.status, location: loc, title: (title || '').slice(0, 100), modelConfig: false, parseErr, alt: alt ? alt[1].slice(0, 160) : null, bytes: html.length };
      continue;
    }
    const summarize = v => {
      if (v == null) return v;
      if (typeof v === 'string') return v.length > 160 ? v.slice(0, 160) + '…(' + v.length + ')' : v;
      if (typeof v !== 'object') return v;
      if (Array.isArray(v)) return v.length > 20 ? '[array ' + v.length + ']' : v.map(summarize);
      const o = {};
      for (const [k, val] of Object.entries(v)) o[k] = summarize(val);
      return o;
    };
    const urls = cfg.urls || {};
    const wishUrls = cfg.addWishGiftUrls || {};
    const keys = Object.keys(cfg);
    const summarized = {};
    for (const k of keys) {
      if (['webtexts', 'selectedEvents', 'budgetList', 'currencyBudgetList', 'currencySymbolList'].includes(k)) summarized[k] = '[omitted ' + (Array.isArray(cfg[k]) ? cfg[k].length : typeof cfg[k]) + ']';
      else summarized[k] = summarize(cfg[k]);
    }
    out[p] = { status: res.status, location: loc, title: (title || '').slice(0, 100), modelConfig: true, configKeys: keys, urlKeys: Object.keys(urls), urls: summarize(urls), wishUrlKeys: Object.keys(wishUrls), wishUrls: summarize(wishUrls), summary: summarized };
  } catch (e) { out[p] = { error: String(e).slice(0, 160) }; }
}
fs.writeFileSync('research/page_configs.json', JSON.stringify(out, null, 2));
for (const [p, v] of Object.entries(out)) {
  console.log('\n=== ' + p + ' ===', v.status, v.location || '', v.title || v.error || '', 'keys=' + (v.configKeys ? v.configKeys.length : 0));
  if (v.urls) console.log('URLS', JSON.stringify(v.urls).slice(0, 1800));
  if (v.wishUrls) console.log('WISH', JSON.stringify(v.wishUrls).slice(0, 1000));
}
