(() => {
  if (window.__apiHookInstalled) { window.__apiLog = []; return 'already installed; log reset'; }
  window.__apiHookInstalled = true;
  window.__apiLog = [];
  const safe = v => { try { return typeof v === 'string' ? v.slice(0, 50000) : JSON.stringify(v)?.slice(0, 50000); } catch { return String(v).slice(0, 1000); } };
  const origOpen = XMLHttpRequest.prototype.open;
  const origSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (method, url) {
    this.__api = { method, url: String(url) };
    return origOpen.apply(this, arguments);
  };
  XMLHttpRequest.prototype.send = function (body) {
    const rec = this.__api || {};
    rec.req = safe(body);
    rec.t = Date.now();
    const done = () => {
      try {
        rec.status = this.status;
        rec.res = safe(this.responseText);
        window.__apiLog.push(rec);
      } catch {}
    };
    this.addEventListener('loadend', done);
    return origSend.apply(this, arguments);
  };
  const origFetch = window.fetch;
  window.fetch = async function (input, init) {
    const rec = { method: (init && init.method) || (input && input.method) || 'GET', url: String((input && input.url) || input), req: safe(init && init.body), t: Date.now() };
    try {
      const res = await origFetch.apply(this, arguments);
      const clone = res.clone();
      clone.text().then(txt => { rec.status = res.status; rec.res = txt.slice(0, 5000); rec.url = res.url || rec.url; window.__apiLog.push(rec); }).catch(() => {});
      return res;
    } catch (e) { rec.error = String(e).slice(0, 200); window.__apiLog.push(rec); throw e; }
  };
  return 'installed';
})()
