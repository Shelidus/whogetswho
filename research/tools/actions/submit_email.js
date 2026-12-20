(async () => {
  const net = [];
  const of = window.fetch;
  window.fetch = async function (...args) {
    const res = await of.apply(this, args);
    try {
      const txt = await res.clone().text();
      net.push({ via: 'fetch', url: String(args[0]?.url || args[0]), status: res.status, req: typeof args[1]?.body === 'string' ? args[1].body.slice(0, 6000) : null, res: txt.slice(0, 6000) });
    } catch {}
    return res;
  };
  const oo = XMLHttpRequest.prototype.open, os = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (m, u, ...r) { this.__m = m; this.__u = u; return oo.call(this, m, u, ...r); };
  XMLHttpRequest.prototype.send = function (b) {
    this.addEventListener('load', () => {
      net.push({ via: 'xhr', method: this.__m, url: this.__u, status: this.status, req: typeof b === 'string' ? b.slice(0, 6000) : null, res: (this.responseText || '').slice(0, 6000) });
    });
    return os.apply(this, arguments);
  };
  const el = document.querySelector('#organiseremail');
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
  set.call(el, 'rea.test@example.com');
  el.dispatchEvent(new Event('input', { bubbles: true }));
  await new Promise(r => setTimeout(r, 300));
  document.querySelector('input.continue').click();
  await new Promise(r => setTimeout(r, 5000));
  return JSON.stringify({
    url: location.href,
    headings: [...document.querySelectorAll('h1,h2,h3,h4')].map(e => e.innerText.trim()).slice(0, 15),
    text: document.body.innerText.replace(/\s+/g, ' ').slice(0, 1600),
    errs: [...document.querySelectorAll('.error-message,[class*=error]')].filter(e => e.offsetParent).map(e => e.innerText.trim().slice(0, 200)),
    net: net.filter(x => { try { return new URL(x.url).hostname.endsWith('drawnames.in') && !/\.(js|css|png|jpg|svg|woff2?|ico)(\?|$)/i.test(x.url); } catch { return false; } }).map(x => ({ ...x, res: x.res.slice(0, 3500), req: x.req ? x.req.slice(0, 5000) : x.req }))
  });
})()
