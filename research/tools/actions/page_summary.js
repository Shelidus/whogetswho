(() => {
  const vis = e => { const r = e.getBoundingClientRect(); const s = getComputedStyle(e); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'; };
  const txt = e => (e.innerText || e.textContent || '').replace(/\s+/g, ' ').trim();
  const main = document.querySelector('main') || document.body;
  const links = [...document.querySelectorAll('a[href]')].filter(vis).map(a => ({ text: txt(a).slice(0, 80), href: a.getAttribute('href') }));
  const seen = new Set();
  const uniqueLinks = links.filter(l => { const k = l.href + '|' + l.text; if (seen.has(k)) return false; seen.add(k); return true; });
  const forms = [...document.querySelectorAll('form')].filter(vis).map(f => ({ action: f.getAttribute('action'), method: f.getAttribute('method'), inputs: [...f.querySelectorAll('input,select,textarea,button')].filter(vis).map(i => ({ tag: i.tagName, type: i.type, id: i.id, name: i.name, placeholder: i.placeholder, value: i.type === 'password' ? '[redacted]' : (i.value || '').slice(0, 80), text: txt(i).slice(0, 60) })).slice(0, 20) }));
  const buttons = [...document.querySelectorAll('button,input[type=button],input[type=submit],input[type=radio]')].filter(vis).map(b => ({ tag: b.tagName, type: b.type, id: b.id, text: (txt(b) || b.value || '').slice(0, 70), dataTestId: b.getAttribute('data-testid') })).slice(0, 30);
  const inputs = [...document.querySelectorAll('main input,main select,main textarea')].filter(vis).map(i => ({ tag: i.tagName, type: i.type, id: i.id, name: i.name, placeholder: i.placeholder, checked: i.checked, value: i.type === 'password' ? '[redacted]' : (i.value || '').slice(0, 70) })).slice(0, 40);
  const cfg = window.modelConfig || null;
  const cfgSummary = cfg ? Object.fromEntries(Object.entries(cfg).filter(([k]) => !['webtexts', 'selectedEvents', 'budgetList', 'ageList', 'datePickerLocale', 'statichost', 'currencySymbolList', 'currencyBudgetList'].includes(k)).map(([k, v]) => [k, typeof v === 'string' ? v.slice(0, 140) : (v && typeof v === 'object' ? (Array.isArray(v) ? '[array ' + v.length + ']' : v) : v)])) : null;
  return JSON.stringify({
    url: location.href,
    title: document.title,
    lang: document.documentElement.lang,
    metaDescription: document.querySelector('meta[name=description]')?.content?.slice(0, 220) || null,
    canonical: document.querySelector('link[rel=canonical]')?.href || null,
    headings: [...document.querySelectorAll('h1,h2,h3')].filter(vis).map(h => h.tagName + ': ' + txt(h)).slice(0, 25),
    mainText: txt(main).slice(0, 3500),
    bodyTail: txt(document.body).slice(-600),
    forms,
    inputs,
    buttons,
    links: uniqueLinks.slice(0, 70),
    cfgSummary
  }, null, 2);
})()
