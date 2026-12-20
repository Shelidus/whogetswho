(async () => {
  const net = [];
  const oo = XMLHttpRequest.prototype.open, os = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (m, u, ...r) { this.__m = m; this.__u = u; return oo.call(this, m, u, ...r); };
  XMLHttpRequest.prototype.send = function (b) {
    this.addEventListener('loadend', () => net.push({ url: this.__u, status: this.status, req: typeof b === 'string' ? b.slice(0, 4000) : null, res: (this.responseText || '').slice(0, 4000) }));
    return os.apply(this, arguments);
  };
  const el = document.querySelector('#organiseremail');
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
  set.call(el, 'rea.test@example.com');
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
  await new Promise(r => setTimeout(r, 500));
  const btn = document.querySelector('input.continue');
  const before = { val: el.value, valid: el.checkValidity(), btnDisabled: btn.disabled, btnClass: btn.className };
  btn.click();
  await new Promise(r => setTimeout(r, 3500));
  return JSON.stringify({ before, url: location.href, errs: [...document.querySelectorAll('.error-message,[class*=error]')].filter(e => e.offsetParent).map(e => e.innerText.trim().slice(0, 200)), net: net.filter(x => /drawnames\.in/.test(x.url || '')), text: document.body.innerText.replace(/\s+/g, ' ').slice(0, 700) });
})()
