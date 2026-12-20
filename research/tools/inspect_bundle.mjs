import fs from 'node:fs';

const BUNDLE = 'C:/Users/shelidus.r/AppData/Local/Temp/opencode/rea-evidence-20261219.json';
const b = JSON.parse(fs.readFileSync(BUNDLE, 'utf8'));
const [cmd, prefix, filter, maxReqArg, maxResArg] = process.argv.slice(2);
const recs = b.records || [];

if (!cmd || cmd === 'list') {
  for (const r of recs) {
    const items = r.normalized_result?.events?.items || [];
    console.log(r.evidence_id.slice(0, 14), r.operation, r.predicate_type, 'events=' + items.length);
  }
  process.exit(0);
}

const rec = recs.find(r => r.evidence_id.startsWith(prefix || '___'));
if (!rec) { console.error('record not found'); process.exit(1); }
const items = rec.normalized_result?.events?.items || [];
const reqs = items.filter(e => e.kind === 'request');
const resps = new Map(items.filter(e => e.kind === 'response').map(e => [e.transaction_id, e]));
const content = items.filter(e => e.kind === 'network-content');
const dec = x => x?.body?.state === 'captured' ? Buffer.from(x.body.content, 'base64').toString('utf8') : null;
const maxReq = Number(maxReqArg) || 1800;
const maxRes = Number(maxResArg) || 1200;

function matching(rx) {
  const out = [];
  for (const q of reqs) {
    const u = q.url?.url || '';
    if (!rx.test(u)) continue;
    if (/\.(js|css|png|jpg|svg|woff2?|ico|json|webp|woff)(\?|$)/i.test(u)) continue;
    const cq = content.find(c => c.transaction_id === q.transaction_id && c.phase === 'request');
    const cs = content.find(c => c.transaction_id === q.transaction_id && c.phase === 'response');
    out.push({ q, u, rq: dec(cq), rs: dec(cs), cs });
  }
  return out;
}

if (cmd === 'apilist') {
  const rx = filter ? new RegExp(filter, 'i') : /^https:\/\/www\.drawnames\.in\//;
  for (const { q, u, rq, rs, cs } of matching(rx)) {
    console.log(q.transaction_id, 'step=' + q.step_index, q.method, u.replace('https://www.drawnames.in', '').slice(0, 140), '->', resps.get(q.transaction_id)?.status, 'reqLen=' + (rq ? rq.length : 0), 'resLen=' + (rs ? rs.length : 0), 'resState=' + (cs?.body?.state || 'none'));
  }
} else if (cmd === 'api') {
  const rx = filter ? new RegExp(filter, 'i') : /^https:\/\/www\.drawnames\.in\//;
  for (const { q, u, rq, rs, cs } of matching(rx)) {
    console.log(`\n### ${q.transaction_id} step=${q.step_index} ${q.method} ${u.replace('https://www.drawnames.in', '')} -> ${resps.get(q.transaction_id)?.status}`);
    if (rq) console.log('REQ', rq.slice(0, maxReq));
    if (rs) console.log('RES', rs.slice(0, maxRes));
    else if (cs) console.log('RES_STATE', cs.body?.state, cs.body?.reason || '');
  }
} else if (cmd === 'sum') {
  const rx = filter ? new RegExp(filter, 'i') : /^https:\/\/www\.drawnames\.in\//;
  const briefMember = m => Object.fromEntries(Object.entries(m || {}).filter(([k, v]) => v !== null && v !== '' && !(Array.isArray(v) && v.length === 0) && !['id', 'isNew', 'errorNameChange', 'showNameChange', 'excludesReadonly'].includes(k)).map(([k, v]) => [k, typeof v === 'string' ? v.slice(0, 70) : v]));
  const summarize = raw => {
    if (raw == null) return null;
    try {
      const o = JSON.parse(raw);
      const root = o.lottery || o;
      const out = {};
      for (const [k, v] of Object.entries(root)) {
        if (k === 'members' || k === 'drawMembers') out[k] = Array.isArray(v) ? v.map(briefMember) : v;
        else if (v !== null && v !== '' && !(Array.isArray(v) && v.length === 0) && v !== false) out[k] = v;
      }
      for (const [k, v] of Object.entries(o)) if (k !== 'lottery') out[k] = (k === 'possibleExcludes' && v && typeof v === 'object') ? Object.fromEntries(Object.entries(v).map(([a, b]) => [a.slice(0, 8), b])) : v;
      return out;
    } catch { return raw.slice(0, 300); }
  };
  for (const { q, u, rq, rs, cs } of matching(rx)) {
    console.log(`\n### ${q.transaction_id} ${q.method} ${u.replace('https://www.drawnames.in', '')} -> ${resps.get(q.transaction_id)?.status}`);
    console.log('REQ', JSON.stringify(summarize(rq)));
    console.log('RES', rs ? JSON.stringify(summarize(rs)) : ('<state ' + (cs?.body?.state || 'none') + '>'));
  }
}
