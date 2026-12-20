import fs from 'node:fs';
const c = JSON.parse(fs.readFileSync('research/page_configs.json', 'utf8'));
const r = s => typeof s === 'string'
  ? s.replace(/([?&]code=)[^&"'\s)]+/gi, '$1<REDACTED>')
  : s;
for (const k of ['/faq', '/gift-finder']) {
  const v = c[k];
  const cfg = v && (v.cfg || v.summary);
  console.log(`\n=== ${k} === topKeys:`, Object.keys(v || {}).join(', '));
  if (cfg) {
    const out = {};
    for (const [kk, vv] of Object.entries(cfg)) {
      if (['webtexts', 'categories', 'ageList', 'datePickerLocale', 'faqCategories', 'questions'].includes(kk)) {
        out[kk] = Array.isArray(vv) ? `[array ${vv.length}]` : '[omitted]';
      } else if (vv && typeof vv === 'object' && !Array.isArray(vv)) {
        out[kk] = Object.fromEntries(Object.entries(vv).map(([a, b]) => [a, r(b)]));
      } else {
        out[kk] = r(vv);
      }
    }
    console.log(JSON.stringify(out, null, 2).slice(0, 2600));
  }
}
