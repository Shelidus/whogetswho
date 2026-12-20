(() => {
  let mc;
  try { mc = typeof modelConfig !== 'undefined' ? modelConfig : null; } catch { mc = null; }
  if (!mc) {
    const sc = [...document.querySelectorAll('script:not([src])')].find(s => s.textContent.includes('var modelConfig'));
    if (sc) {
      const m = sc.textContent.match(/var modelConfig = JSON\.parse\('(.*)'\);/s);
      if (m) { try { mc = JSON.parse(m[1].replace(/\\'/g, "'")); } catch (e) { return JSON.stringify({ error: String(e).slice(0, 200), rawPreview: sc.textContent.slice(0, 500) }); } }
    }
  }
  if (!mc) return JSON.stringify({ error: 'modelConfig not found' });
  const summarize = (v, depth = 0) => {
    if (v === null || v === undefined) return v;
    if (typeof v === 'string') return v.length > 220 ? v.slice(0, 220) + '…(' + v.length + ')' : v;
    if (typeof v !== 'object') return v;
    if (Array.isArray(v)) {
      if (v.length > 12) return { __array: v.length, sample: v.slice(0, 4).map(x => summarize(x, depth + 1)) };
      return v.map(x => summarize(x, depth + 1));
    }
    if (depth >= 2) return { __keys: Object.keys(v).slice(0, 20), __count: Object.keys(v).length };
    const out = {};
    for (const [k, val] of Object.entries(v)) out[k] = summarize(val, depth + 1);
    return out;
  };
  return JSON.stringify({ keys: Object.keys(mc), config: summarize(mc, 0) });
})()
