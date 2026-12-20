// Minimal CDP helper for screenshots and read-only DOM/text queries.
// Usage:
//   node cdp.mjs shot <out.png> [width height] [targetIdOrUrlSubstring]
//   node cdp.mjs eval <expression> [targetIdOrUrlSubstring]
import fs from 'node:fs';

const ENDPOINT = 'http://127.0.0.1:9222';
const [cmd, ...args] = process.argv.slice(2);

async function pickTarget(filter) {
  const list = await (await fetch(`${ENDPOINT}/json/list`)).json();
  const pages = list.filter(t => t.type === 'page' && /^https?:/.test(t.url));
  if (filter) {
    const byId = pages.find(t => t.id === filter);
    if (byId) return byId;
    const byUrl = pages.find(t => t.url.includes(filter));
    if (byUrl) return byUrl;
  }
  const dn = pages.find(t => t.url.includes('drawnames.in'));
  if (dn) return dn;
  if (!pages.length) throw new Error('No HTTP(S) page targets');
  return pages[0];
}

function connect(wsUrl) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    let nextId = 1;
    const pending = new Map();
    ws.addEventListener('open', () => resolve({
      send(method, params = {}) {
        return new Promise((res, rej) => {
          const id = nextId++;
          pending.set(id, { res, rej });
          ws.send(JSON.stringify({ id, method, params }));
        });
      },
      close() { ws.close(); }
    }));
    ws.addEventListener('error', reject);
    ws.addEventListener('message', ev => {
      const msg = JSON.parse(ev.data);
      if (msg.id && pending.has(msg.id)) {
        const { res, rej } = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) rej(new Error(JSON.stringify(msg.error)));
        else res(msg.result);
      }
    });
  });
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

if (cmd === 'shot') {
  const out = args[0];
  let w = Number(args[1]) || 0;
  let h = Number(args[2]) || 0;
  const target = await pickTarget(args[3]);
  const c = await connect(target.webSocketDebuggerUrl);
  try {
    if (w && h) {
      await c.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: w < 700 });
      await sleep(500);
    }
    const r = await c.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
    fs.mkdirSync(out.replace(/[\\/][^\\/]+$/, ''), { recursive: true });
    fs.writeFileSync(out, Buffer.from(r.data, 'base64'));
    console.log(JSON.stringify({ ok: true, out, bytes: fs.statSync(out).size, target: { id: target.id, url: target.url } }));
    if (w && h) await c.send('Emulation.clearDeviceMetricsOverride');
  } finally { c.close(); }
} else if (cmd === 'eval') {
  let expr = args[0];
  if (expr.startsWith('@')) expr = fs.readFileSync(expr.slice(1), 'utf8');
  const target = await pickTarget(args[1]);
  const c = await connect(target.webSocketDebuggerUrl);
  try {
    const r = await c.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) {
      console.error(JSON.stringify(r.exceptionDetails));
      process.exitCode = 1;
    } else {
      console.log(typeof r.result?.value === 'string' ? r.result.value : JSON.stringify(r.result?.value, null, 2));
    }
  } finally { c.close(); }
} else if (cmd === 'clearcookies') {
  const target = await pickTarget(args[0]);
  const c = await connect(target.webSocketDebuggerUrl);
  try {
    await c.send('Network.enable');
    await c.send('Network.clearBrowserCookies');
    console.log(JSON.stringify({ ok: true, cleared: true }));
  } finally { c.close(); }
} else if (cmd === 'cookies') {
  const target = await pickTarget(args[0]);
  const c = await connect(target.webSocketDebuggerUrl);
  try {
    const r = await c.send('Network.getAllCookies');
    const out = (r.cookies || []).filter(x => /drawnames/i.test(x.domain)).map(x => ({ name: x.name, domain: x.domain, path: x.path, httpOnly: x.httpOnly, secure: x.secure, sameSite: x.sameSite, session: x.session, expires: Math.round(x.expires), valueLen: (x.value || '').length }));
    console.log(JSON.stringify(out, null, 2));
  } finally { c.close(); }
} else if (cmd === 'click') {
  const target = await pickTarget(args[1]);
  const c = await connect(target.webSocketDebuggerUrl);
  try {
    let sel = args[0], idx = 0;
    if (sel.startsWith('idx:')) { const p = sel.slice(4).split('|'); idx = Number(p[0]); sel = p.slice(1).join('|'); }
    await c.send('Runtime.evaluate', { expression: `(()=>{const e=document.querySelectorAll(${JSON.stringify(sel)})[${idx}]; if(e) e.scrollIntoView({block:'center',inline:'center',behavior:'instant'});})()` });
    await sleep(350);
    const r = await c.send('Runtime.evaluate', { expression: `(()=>{const e=document.querySelectorAll(${JSON.stringify(sel)})[${idx}]; if(!e) return null; const b=e.getBoundingClientRect(); return {x:b.left+b.width/2,y:b.top+b.height/2,w:b.width,h:b.height,txt:(e.innerText||e.value||'').trim().slice(0,80)};})()`, returnByValue: true });
    const pt = r.result?.value;
    if (!pt || !pt.w) { console.log(JSON.stringify({ ok: false, error: 'not found or zero-size', selector: args[0] })); process.exitCode = 1; }
    else {
      await sleep(150);
      for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) {
        await c.send('Input.dispatchMouseEvent', { type, x: pt.x, y: pt.y, button: 'left', buttons: type === 'mousePressed' ? 1 : 0, clickCount: 1 });
        await sleep(40);
      }
      await sleep(Number(args[2]) || 650);
      console.log(JSON.stringify({ ok: true, clicked: pt, url: (await c.send('Runtime.evaluate', { expression: 'location.href', returnByValue: true })).result?.value }));
    }
  } finally { c.close(); }
} else if (cmd === 'goto') {
  const target = await pickTarget(args[1]);
  const c = await connect(target.webSocketDebuggerUrl);
  try {
    await c.send('Page.enable');
    await c.send('Page.navigate', { url: args[0] });
    await sleep(Number(args[2]) || 3000);
    const r = await c.send('Runtime.evaluate', { expression: 'JSON.stringify({url:location.href,title:document.title})', returnByValue: true });
    console.log(r.result?.value || '');
  } finally { c.close(); }
} else {
  console.error('Usage: node cdp.mjs shot <out.png> [w h] [target] | eval <expr|@file> [target] | goto <url> [target] [waitMs] | cookies | clearcookies');
  process.exit(2);
}
