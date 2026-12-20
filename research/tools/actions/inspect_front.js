(() => {
  const scripts = [...document.querySelectorAll('script[src]')].map(s => s.getAttribute('src'));
  const links = [...document.querySelectorAll('link[href]')].map(l => ({ rel: l.getAttribute('rel'), href: l.getAttribute('href') })).filter(x => ['preload', 'modulepreload', 'prefetch', 'stylesheet', 'manifest', 'icon'].includes(x.rel));
  const metas = [...document.querySelectorAll('meta')].map(m => ({ name: m.getAttribute('name') || m.getAttribute('property'), content: (m.getAttribute('content') || '').slice(0, 160) })).filter(m => m.name && /description|generator|og:|twitter:|viewport|robots|application-name/i.test(m.name));
  const nuxtKeys = window.__NUXT__ ? Object.keys(window.__NUXT__) : null;
  let nuxtConfig = null;
  try {
    const c = window.__NUXT__?.config?.public || window.__NUXT__?.config || window.useNuxtApp?.()?.$config?.public;
    if (c) nuxtConfig = Object.fromEntries(Object.entries(c).map(([k, v]) => [k, typeof v === 'string' ? v.slice(0, 160) : v && typeof v === 'object' ? Object.keys(v).slice(0, 20) : v]));
  } catch (e) { nuxtConfig = String(e).slice(0, 120); }
  const resources = performance.getEntriesByType('resource');
  const byDomain = {};
  for (const r of resources) { try { const h = new URL(r.name).hostname; byDomain[h] = (byDomain[h] || 0) + 1; } catch {} }
  return JSON.stringify({
    url: location.href,
    title: document.title,
    lang: document.documentElement.lang,
    scripts,
    links: links.slice(0, 40),
    metas,
    nuxtKeys,
    nuxtConfig,
    byDomain,
    nuxtGlobals: Object.keys(window).filter(k => /nuxt|axios|app|pinia|vue/i.test(k)).slice(0, 30),
    scriptCount: document.scripts.length,
    inlineScripts: [...document.querySelectorAll('script:not([src])')].map(s => ({ id: s.id, type: s.type, len: s.textContent.length, preview: s.textContent.trim().slice(0, 100) })).slice(0, 12)
  });
})()
