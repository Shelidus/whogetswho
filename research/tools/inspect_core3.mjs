import fs from 'node:fs';
import path from 'node:path';

const DIR = 'C:/Users/shelidus.r/AppData/Local/Temp/opencode/dn-assets';
const read = f => fs.readFileSync(path.join(DIR, f), 'utf8');
const clean = s => s.replace(/([?&]code=)[^&"'`\s)]+/gi, '$1<REDACTED>').replace(/\s+/g, ' ');
const around = (src, needle, b = 80, a = 320) => {
  const i = src.indexOf(needle);
  return i >= 0 ? clean(src.slice(Math.max(0, i - b), i + a)) : `[NOT FOUND: ${needle}]`;
};

const ut = read('Cw9P5RFMm07qPOf_2.js');
console.log('=== Cw9P5R email validator ===');
console.log(around(ut, 'getEmailErrorWebtextId', 0, 520));

const g = read('CiGTu-1u_K3DHOOC.js');
console.log('\n=== CiGTu localStorage & preparePostData & OTP trigger ===');
console.log('getLotteryData:', around(g, 'getLotteryData(){', 0, 320));
console.log('preparePostDataDef:', around(g, 'preparePostData(e){', 0, 360));
console.log('otpStepTrigger:', around(g, 'userRequiresAuthentication', 120, 260));
console.log('otpVerifiedHandler:', around(g, 'onOtpVerified', 40, 280));
console.log('checkExcludesResp:', around(g, 'lotterySubmittedTimestamp==', 60, 420));

const o = read('BtW3mHVAE-hlCWpR.js');
console.log('\n=== BtW3mH 409/429 & resend ===');
console.log(around(o, 'i==409', 40, 380));
console.log('props:', around(o, 'props:{', 0, 360));

const dc = read('DCk7OJJeOzbAkkDC.js');
console.log('\n=== DCk7OJ password validation ===');
console.log(around(dc, 'password', 40, 380));

const gf = read('CyxK5nxuKInhP2V_.js');
console.log('\n=== CyxK5n Gift Finder search payload ===');
console.log('getSearchGifts:', around(gf, 'getSearchGifts', 80, 420));
console.log('logSelectGift:', around(gf, 'logSelectGift', 40, 340));

const dm = read('DM43VpOApxJWv_kG2.js');
console.log('\n=== DM43Vp AI recs & details ===');
console.log('getGiftRecommendations:', around(dm, 'getGiftRecommendations', 180, 360));
console.log('logDetailsGifts:', around(dm, 'logDetailsGifts', 60, 260));

const rz = read('raZ-YicAXfz6WUfm2.js');
console.log('\n=== raZ-Yi exclusions helper ===');
console.log(clean(rz.slice(0, 500)));
