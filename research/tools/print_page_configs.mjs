import fs from 'node:fs';
const cfg = JSON.parse(fs.readFileSync('research/page_configs.json', 'utf8'));
const pages = process.argv.slice(2).length ? process.argv.slice(2) : ['/new-celebration', '/retrieve', '/retrieve-last-year', '/my-wish-lists', '/my-wish-lists/create', '/account/sign-in'];
for (const p of pages) {
  const c = cfg[p];
  console.log('\n=== ' + p + ' ===', c?.status, c?.title);
  if (!c || !c.summary) { console.log(JSON.stringify(c).slice(0, 800)); continue; }
  for (const [k, v] of Object.entries(c.summary)) {
    if (['urls', 'addWishGiftUrls', 'selectedEvents', 'budgetList', 'webtexts'].includes(k)) continue;
    let s = JSON.stringify(v);
    if (s && s.length > 650) s = s.slice(0, 650) + '…';
    console.log(k + ':', s);
  }
}
