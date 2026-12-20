import fs from 'node:fs';
const r = s => String(s).replace(/([?&]code=)[^&\s"']+/gi, '$1<REDACTED>');
for (const f of ['research/page_faq.json', 'research/page_gift_finder.json']) {
  const buf = fs.readFileSync(f);
  const txt = buf[0] === 0xff && buf[1] === 0xfe ? buf.toString('utf16le') : buf.toString('utf8');
  const j = JSON.parse(txt.replace(/^\uFEFF/, ''));
  console.log(`\n=== ${f} ===`);
  console.log('url:', j.url, '| title:', j.title);
  console.log('inputs:', (j.inputs || []).map(x => `${x.type}:${x.name || x.placeholder || ''}`).slice(0, 12).join(', '));
  console.log('buttons:', (j.buttons || []).map(x => (x.text || '').trim()).filter(Boolean).slice(0, 15).join(' | '));
  console.log('mainText:\n' + r((j.mainText || '').slice(0, 1200)));
}
