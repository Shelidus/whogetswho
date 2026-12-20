import fs from 'node:fs';

function redact(s) {
  return String(s).replace(/([?&]code=)[^&"'`\s)]+/gi, '$1<REDACTED>');
}

async function fetchSummary(urlPath) {
  const res = await fetch(`https://www.drawnames.in${urlPath}`, { headers: { 'User-Agent': 'Mozilla/5.0' } });
  const html = await res.text();
  const title = (html.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1]?.trim() || null;
  const h1 = (html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i) || [])[1]?.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim() || null;
  // Find inline JSON config objects (:config="..." or data-config or modelConfig)
  const configAttr = html.match(/:config="([^"]+)"/);
  const modelMatch = html.match(/var\s+modelConfig\s*=\s*(\{[\s\S]*?\});/);
  const faqMatches = [...html.matchAll(/<h[23][^>]*>([\s\S]*?)<\/h[23]>/gi)].map(m => m[1].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim()).filter(Boolean).slice(0, 15);
  let cfgKeys = [];
  let urls = {};
  let hasAiFaq = false;
  if (configAttr) {
    try {
      const decoded = configAttr[1].replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&#x27;/g, "'").replace(/&#xD;&#xA;/g, ' ');
      const obj = JSON.parse(decoded);
      cfgKeys = Object.keys(obj);
      if (obj.urls && typeof obj.urls === 'object') {
        for (const [k, v] of Object.entries(obj.urls)) urls[k] = redact(v);
      }
      hasAiFaq = /helpdesk|aiFaq/i.test(decoded);
    } catch { cfgKeys = ['parse_error']; }
  }
  const summary = {
    path: urlPath,
    status: res.status,
    title,
    h1,
    hasModelConfig: Boolean(modelMatch),
    configKeys: cfgKeys.slice(0, 35),
    configKeyCount: cfgKeys.length,
    redactedUrls: urls,
    headingsSample: faqMatches,
    hasAiFaq: hasAiFaq || /aiFaq|api\/helpdesk/i.test(html),
    htmlBytes: html.length,
  };
  return summary;
}

const [faq, gf] = await Promise.all([fetchSummary('/faq'), fetchSummary('/gift-finder')]);
const out = { checkedAt: new Date().toISOString(), faq, giftFinder: gf };
fs.writeFileSync('research/public_faq_giftfinder_summary.json', JSON.stringify(out, null, 2), 'utf8');
console.log(JSON.stringify(out, null, 2));
