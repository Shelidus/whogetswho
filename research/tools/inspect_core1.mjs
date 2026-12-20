import fs from 'node:fs';
import path from 'node:path';

const DIR = 'C:/Users/shelidus.r/AppData/Local/Temp/opencode/dn-assets';
const read = f => fs.readFileSync(path.join(DIR, f), 'utf8');
const clean = s => s.replace(/([?&]code=)[^&"'`\s)]+/gi, '$1<REDACTED>').replace(/\s+/g, ' ');

console.log('=== CiGTu-1u_K3DHOOC.js (Generator steps & payload) ===');
const g = read('CiGTu-1u_K3DHOOC.js');
const pIdx = g.indexOf('let P=[');
console.log('Step array/consts:', clean(g.slice(Math.max(0, pIdx - 100), pIdx + 450)));
const dIdx = g.indexOf('data(){');
console.log('data():', clean(g.slice(dIdx, dIdx + 900)));
const ppIdx = g.indexOf('preparePostData(');
console.log('preparePostData:', clean(g.slice(ppIdx, ppIdx + 700)));
const chIdx = g.indexOf('__RequestVerificationToken');
console.log('CSRF check:', chIdx >= 0 ? clean(g.slice(Math.max(0, chIdx - 150), chIdx + 300)) : 'NONE');
for (const k of ['checkorganiser', 'checknames', 'checkexcludes', 'checkgroupname', 'checkmessage', 'checkdetails', 'AddOtpCode', 'add/finished']) {
  const i = g.indexOf(k);
  if (i >= 0) console.log(`[${k}]:`, clean(g.slice(Math.max(0, i - 100), i + 260)));
}
console.log('\n=== BtW3mHVAE-hlCWpR.js (OTP component) ===');
const o = read('BtW3mHVAE-hlCWpR.js');
const oi = o.indexOf('methods:{');
console.log(clean(o.slice(oi, oi + 1900)));
const oc = o.indexOf('isValidOtpCode');
if (oc >= 0) console.log('[isValidOtpCode]:', clean(o.slice(Math.max(0, oc - 80), oc + 200)));

console.log('\n=== DgeiasRDlXTql1KS2.js (HTTP wrapper) ===');
console.log(clean(read('DgeiasRDlXTql1KS2.js').slice(0, 1400)));
