import fs from 'node:fs';
import path from 'node:path';

const DIR = 'C:/Users/shelidus.r/AppData/Local/Temp/opencode/dn-assets';

function redact(str) {
  return str
    .replace(/([?&]code=)[^&"'`\s)]+/gi, '$1<REDACTED>')
    .replace(/(clientId["']?\s*[:=]\s*["'])([^"']+)(["'])/gi, '$1<REDACTED>$3');
}

function sliceAround(src, patterns, before = 120, after = 360) {
  const hits = [];
  for (const pat of patterns) {
    const re = new RegExp(pat, 'g');
    let m;
    while ((m = re.exec(src)) !== null) {
      const s = Math.max(0, m.index - before);
      const e = Math.min(src.length, m.index + m[0].length + after);
      hits.push({ match: m[0], ctx: redact(src.slice(s, e).replace(/\s+/g, ' ')) });
      if (hits.length > 25) break;
    }
  }
  return hits;
}

function extractModule(name, patterns) {
  const src = fs.readFileSync(path.join(DIR, name), 'utf8');
  const hits = sliceAround(src, patterns, 100, 320);
  // Dedupe overlapping contexts roughly
  const out = [`### ${name} (${src.length} B)`];
  const seen = new Set();
  for (const h of hits) {
    const key = h.ctx.slice(0, 80);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(`- [${h.match}] ${h.ctx}`);
  }
  return out.join('\n');
}

const sections = [
  extractModule('CiGTu-1u_K3DHOOC.js', [
    'preparePostData', 'stepNames', 'stepExcludes', 'stepEvent', 'stepEventDate',
    'stepBudget', 'stepMessage', 'stepDetails', 'stepOtp', 'stepFinished',
    '/lottery/check\\w+', '/Lottery/Add\\w*', 'isValid', 'currentPage',
    'this\\.lottery\\b', 'requestVerificationToken|__RequestVerificationToken'
  ]),
  extractModule('BkR68O7WxMChD-Gg.js', [
    'checkOrganizerName', 'checkMembers', 'checkNewMember', 'isValidEmail',
    'import', 'participatesInDraw', 'maxGroupSize', 'minGroupSize', 'intervalExtraMembers'
  ]),
  extractModule('BcxCyUDuX0J5avKF2.js', [
    'excludesType', 'excludeType', 'errorExcludes', 'possibleExcludes', 'excludes\\b'
  ]),
  extractModule('BrEv17JHVUz_J_c22.js', [
    'errorSelectedEvent', 'errorGroupName', 'isValidEmail', 'errorDetails', 'email'
  ]),
  extractModule('BDU2WKMsN1jWmEWL2.js', [
    'budget', 'eventDate', 'messageMaxTextLength', 'message', 'initialMessage'
  ]),
  extractModule('BtW3mHVAE-hlCWpR.js', [
    'requestUrl', 'verifyUrl', 'isValidOtpCode', 'remainingSeco', 'otpVerificationErrorMessage', 'errorCode|status'
  ]),
  extractModule('BXBSirk2r-EFDIz0.js', [
    'submitAction', 'check-profile', 'otpVerified', 'continuationUrl', 'hasPassword', 'errorMessage'
  ]),
  extractModule('B7_-wjjbsY_iWfOm.js', [
    'external-login', 'signed-in', 'errorSignIn', 'provider', 'google|facebook'
  ]),
  extractModule('DTymlrVmCopyoWGT.js', [
    'submitCheckNameAction', 'submitAddWishlistAction', 'logStepUrl', 'step==`', 'errorName'
  ]),
  extractModule('lnEmP7gCvQLYV4Qy2.js', [
    '/api/helpdesk/question', '/api/helpdesk/feedback', 'status==429', 'traceId', 'getCategoryIcon'
  ]),
  extractModule('DgeiasRDlXTql1KS2.js', [
    '__RequestVerificationToken|headers|timeout|reSend|fetch|XMLHttpRequest|axios'
  ]),
  extractModule('Cw9P5RFMm07qPOf_2.js', [
    'isValidEmail', '/Logging/PageviewDetails', 'gtm_push'
  ])
];

const report = sections.join('\n\n');
fs.writeFileSync('research/static_contracts_extract.txt', report, 'utf8');
console.log(`Wrote research/static_contracts_extract.txt (${report.length} bytes)`);
