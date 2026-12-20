import fs from 'node:fs';
import path from 'node:path';

const DIR = 'C:/Users/shelidus.r/AppData/Local/Temp/opencode/dn-assets';
const read = f => fs.readFileSync(path.join(DIR, f), 'utf8');
const clean = s => s.replace(/([?&]code=)[^&"'`\s)]+/gi, '$1<REDACTED>').replace(/\s+/g, ' ');
const around = (src, needle, b = 80, a = 320) => {
  const i = src.indexOf(needle);
  return i >= 0 ? clean(src.slice(Math.max(0, i - b), i + a)) : `[NOT FOUND: ${needle}]`;
};

const g = read('CiGTu-1u_K3DHOOC.js');
console.log('=== CiGTu (deep) ===');
console.log('storage:', around(g, 'getLotteryData(', 20, 450));
console.log('preparePostDataDef:', around(g, 'preparePostData(', 100, 450));
console.log('submitNames/Org:', around(g, 'this.lotterySubmitted=!0;var i=t?', 200, 260));
console.log('checkgroupname+:', around(g, 'checkgroupname', 40, 450));
console.log('checkdetails+:', around(g, 'TransactionTimecode', 100, 700));
console.log('logStep:', around(g, 'AddOtpCode', 600, 120));

const o = read('BtW3mHVAE-hlCWpR.js');
console.log('\n=== BtW3mH (OTP payloads & errors) ===');
console.log('requestOtp:', around(o, 'memberEmail;this.$http.post', 180, 520));
console.log('verifyOtp:', around(o, 'otpSubmitted=!1,this.$emit', 260, 600));

const m = read('BkR68O7WxMChD-Gg.js');
console.log('\n=== BkR68O (Members & import) ===');
console.log('checkMembers:', around(m, 'checkMembers(', 20, 450));
console.log('import:', around(m, 'split(', 120, 420));
console.log('toggle:', around(m, 'participatesInDraw', 120, 320));

const ex = read('BcxCyUDuX0J5avKF2.js');
console.log('\n=== BcxCyU (Exclusions) ===');
console.log('excludesType:', around(ex, 'excludesType', 100, 420));
console.log('excludeType:', around(ex, 'excludeType', 100, 420));

const bx = read('BXBSirk2r-EFDIz0.js');
console.log('\n=== BXBSir (Account login) ===');
console.log('submit:', around(bx, 'this.config.submitAction', 120, 420));
console.log('checkProfile:', around(bx, 'check-profile', 80, 260));

const ext = read('B7_-wjjbsY_iWfOm.js');
console.log('\n=== B7_-wj (External login) ===');
console.log('extLogin:', around(ext, 'external-login', 120, 420));

const wl = read('DTymlrVmCopyoWGT.js');
console.log('\n=== DTymlr (Wishlist create) ===');
console.log('checkName:', around(wl, 'submitCheckNameAction', 100, 420));
console.log('addWishlist:', around(wl, 'submitAddWishlistAction', 100, 420));

const fq = read('lnEmP7gCvQLYV4Qy2.js');
console.log('\n=== lnEmP7 (Helpdesk FAQ) ===');
console.log('question:', around(fq, '/api/helpdesk/question', 100, 360));
console.log('feedback:', around(fq, '/api/helpdesk/feedback', 100, 260));

const ut = read('Cw9P5RFMm07qPOf_2.js');
console.log('\n=== Cw9P5R (Utils) ===');
console.log('isValidEmail:', around(ut, 'isValidEmail', 40, 260));
