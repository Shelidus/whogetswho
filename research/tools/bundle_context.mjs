import fs from 'node:fs';
import path from 'node:path';
const DIR = 'C:/Users/shelidus.r/AppData/Local/Temp/opencode/dn-assets';
const rx = new RegExp(process.argv[2] || '/Lottery/', 'g');
const radius = Number(process.argv[3]) || 180;
const max = Number(process.argv[4]) || 30;
let shown = 0;
for (const f of fs.readdirSync(DIR).filter(x => x.endsWith('.js'))) {
  const txt = fs.readFileSync(path.join(DIR, f), 'utf8');
  let m;
  while ((m = rx.exec(txt)) && shown < max) {
    const start = Math.max(0, m.index - radius), end = Math.min(txt.length, m.index + radius);
    console.log(`--- ${f} @${m.index} ---\n${txt.slice(start, end).replace(/\s+/g, ' ')}`);
    shown++;
    if (m.index === rx.lastIndex) rx.lastIndex++;
  }
  if (shown >= max) break;
}
