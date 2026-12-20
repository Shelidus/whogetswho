import fs from 'node:fs';
import path from 'node:path';
const DIR = 'C:/Users/shelidus.r/AppData/Local/Temp/opencode/dn-assets';
const files = fs.readdirSync(DIR).filter(f => f.endsWith('.js'));
const hits = new Map();
function add(kind, value, file) {
  const key = kind + '|' + value;
  if (!hits.has(key)) hits.set(key, { kind, value, files: new Set() });
  hits.get(key).files.add(file);
}
for (const f of files) {
  const txt = fs.readFileSync(path.join(DIR, f), 'utf8');
  // Quoted path-like strings
  for (const m of txt.matchAll(/["'`]((?:\/|https?:\/\/)[A-Za-z0-9_?&={}@\/.:%~+-]{3,160})["'`]/g)) {
    const v = m[1];
    if (/\.(js|css|png|jpe?g|svg|webp|woff2?|ico|gif)(\?|$)/i.test(v)) continue;
    if (/^https?:\/\/(www\.)?(facebook|google|googletagmanager|analytics|pinterest|snapchat|bing|tiktok|w3\.org)/i.test(v)) continue;
    if (v.startsWith('/Content/') || v.startsWith('/dist/')) continue;
    add('path', v, f);
  }
  // $http calls with nearby url
  for (const m of txt.matchAll(/\$http\.(get|post|put|delete|patch)\(([^)]{0,220})/g)) {
    const snippet = m[2].replace(/\s+/g, ' ').slice(0, 180);
    add('http', m[1].toUpperCase() + ' ' + snippet, f);
  }
  for (const m of txt.matchAll(/\$http\.(get|post|put|delete|patch)\(`([^`]+)`/g)) add('http-url', m[1].toUpperCase() + ' ' + m[2], f);
  for (const m of txt.matchAll(/axios\.(get|post|put|delete|patch)\(([^)]{0,180})/g)) add('axios', m[1].toUpperCase() + ' ' + m[2].replace(/\s+/g, ' '), f);
}
const out = [...hits.values()].map(h => ({ kind: h.kind, value: h.value, files: [...h.files] }));
fs.writeFileSync('research/api_scan.json', JSON.stringify(out, null, 2));
const apiPaths = out.filter(x => x.kind === 'path' && (/^\/(api|account|Lottery|lottery|wish|Wish|Group|group|Friend|friend|Retrieve|retrieve|Invitation|invitation|Redirect|dist|organiser|gift|gift-finder|my-|new-|retrieve|secret-santa-generator)/i.test(x.value)));
console.log('TOTAL path literals', out.filter(x => x.kind === 'path').length, 'api-like', apiPaths.length);
for (const x of apiPaths.sort((a, b) => a.value.localeCompare(b.value))) console.log('PATH', x.value.slice(0, 160), '[' + x.files.slice(0, 2).join(',') + ']');
console.log('\nHTTP CALLS', out.filter(x => x.kind === 'http' || x.kind === 'http-url' || x.kind === 'axios').length);
for (const x of out.filter(x => x.kind !== 'path').slice(0, 80)) console.log(x.kind.toUpperCase(), x.value.slice(0, 180), '[' + x.files[0] + ']');
