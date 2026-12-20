import fs from 'node:fs';
import path from 'node:path';

const DIR = 'C:/Users/shelidus.r/AppData/Local/Temp/opencode/dn-assets';

function redact(str) {
  return str
    .replace(/([?&]code=)[^&"'`\s)]+/gi, '$1<REDACTED>')
    .replace(/(clientId["']?\s*[:=]\s*["'])([^"']+)(["'])/gi, '$1<REDACTED>$3');
}

function summarizeFile(name) {
  const full = path.join(DIR, name);
  const src = fs.readFileSync(full, 'utf8');
  const lines = [];
  lines.push(`=== ${name} (${src.length} B) ===`);

  // Framework / module signature clues
  const imports = [...src.matchAll(/from\s*["']([^"']+)["']/g)].map(m => m[1]);
  if (imports.length) lines.push(`imports: ${[...new Set(imports)].slice(0, 12).join(', ')}`);

  // Routes / URL literals / API endpoints
  const urls = [...new Set([...src.matchAll(/["'`](\/(?:api|Lottery|lottery|Account|account|EventWishlist|eventwishlist|Logging|gifts|Redirect|friend|my-wish-lists|retrieve|secret-santa)[^"'`\s$]{0,90})["'`]/g)].map(m => m[1]))];
  if (urls.length) lines.push(`paths(${urls.length}): ${urls.map(redact).join(' | ')}`);

  // HTTP calls (.post / .get / .put / .delete / fetch)
  const calls = [];
  for (const m of src.matchAll(/\.(post|get|put|delete)\s*\(/g)) {
    const start = Math.max(0, m.index - 20);
    const end = Math.min(src.length, m.index + 160);
    calls.push(redact(src.slice(start, end).replace(/\s+/g, ' ')));
  }
  if (calls.length) lines.push(`httpCalls(${calls.length}):\n  - ${calls.slice(0, 12).join('\n  - ')}`);

  // Error / validation / status references
  const errs = [...new Set([...src.matchAll(/(hasError|error[A-Z]\w*|catch\s*\([^)]*\)|\.status\s*[=!]==?\s*\d{3}|validator|validation|isValid\w*|check[A-Z]\w*)/g)].map(m => m[1]))];
  if (errs.length) lines.push(`validation/errors(${errs.length}): ${errs.slice(0, 25).join(', ')}`);

  // State/step clues
  const steps = [...new Set([...src.matchAll(/(step\s*[=:]=?\s*["'`]?\w+|currentStep|nextStep|prevStep|goToStep|lottery\.|transactionId|publicOrganiserId|publicTimecode|otpCode|otpVerify|resend)/gi)].map(m => m[1]))];
  if (steps.length) lines.push(`state/steps(${steps.length}): ${steps.slice(0, 25).join(', ')}`);

  return lines.join('\n');
}

const files = fs.readdirSync(DIR).filter(f => f.endsWith('.js')).sort((a, b) => fs.statSync(path.join(DIR, b)).size - fs.statSync(path.join(DIR, a)).size);
const out = files.map(summarizeFile).join('\n\n');
fs.writeFileSync('research/static_bundle_index.txt', out, 'utf8');
console.log(`Wrote research/static_bundle_index.txt (${files.length} files, ${out.length} bytes)`);
