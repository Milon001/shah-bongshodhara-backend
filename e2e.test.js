'use strict';
const Module = require('module');
const store = { members: {}, users: {}, rateLimits: {} };
const authUsers = {};
const coll = (n) => ({
  doc: (id) => ({
    get: async () => ({ exists: n === 'x' ? false : id in store[n], data: () => store[n][id] }),
    set: async (v) => { store[n][id] = v; }
  }),
  get: async () => ({ docs: Object.entries(store[n]).map(([id, d]) => ({ id, data: () => d })) })
});
class HttpsError extends Error { constructor(code, msg) { super(msg); this.code = code; } }
const fakes = {
  'firebase-functions/v2/https': { onCall: (_o, fn) => fn, HttpsError },
  'firebase-admin': {
    initializeApp() {},
    firestore: () => ({ collection: coll }),
    auth: () => ({
      getUserByEmail: async (e) => { if (authUsers[e]) return authUsers[e]; const x = new Error('nf'); x.code = 'auth/user-not-found'; throw x; },
      createUser: async ({ email }) => (authUsers[email] = { uid: 'uid_' + email })
    })
  }
};
const orig = Module._load;
Module._load = function (req, ...r) { return fakes[req] || orig.call(this, req, ...r); };
const fn = require('./index.js');

store.members = {
  sukaru: { name: 'মোঃ সুকারু শাহ', gender: 'male', spouse: 'রহিমা বেগম', spouseRelation: 'wife' },
  tozzmel: { name: 'তোজাম্মেল শাহ', parentId: 'sukaru', gender: 'male', spouse: 'ফাতেমা খাতুন', spouseRelation: 'wife' },
};
store.users = {
  a: { name: 'মূল সুপার', role: 'super_admin', phone: '01711111111', email: 's@x.com' },
  b: { name: 'সাধারণ অ্যাডমিন', role: 'admin', phone: '01822222222', email: 'b@x.com' },
};
const req = (data, ip = '1.1.1.1') => ({ data, rawRequest: { headers: { 'x-forwarded-for': ip } } });
const base = { name: 'x', phone: '01700000000', password: 'secret1' };
let pass = 0, fail = 0;
const check = (n, c) => { c ? pass++ : fail++; console.log(c ? 'PASS' : 'FAIL', n); };
const code = async (p) => { try { await p; return 'ok'; } catch (e) { return e.code + ':' + e.message; } };

(async () => {
  check('সঠিক বাবা-মা → সফল', await code(fn.registerWithFamily(req({ ...base, email: 'u1@g.com', fatherName: 'তোজাম্মেল শাহ', motherName: 'ফাতেমা খাতুন' }))) === 'ok');
  check('user doc: role=user, পাসওয়ার্ড ডাটাবেজে নেই', store.users['uid_u1@g.com'] && store.users['uid_u1@g.com'].role === 'user' && !('password' in store.users['uid_u1@g.com']));
  check('একই Gmail দ্বিতীয়বার → ব্যর্থ', (await code(fn.registerWithFamily(req({ ...base, email: 'u1@g.com', fatherName: 'তোজাম্মেল শাহ', motherName: 'ফাতেমা খাতুন' })))).startsWith('already-exists'));
  check('দাদা+দাদি → সফল', await code(fn.registerWithFamily(req({ ...base, email: 'u2@g.com', fatherName: 'সুকারু শাহ', motherName: 'রহিমা বেগম' }))) === 'ok');
  const mixed = await code(fn.registerWithFamily(req({ ...base, email: 'u3@g.com', fatherName: 'তোজাম্মেল শাহ', motherName: 'রহিমা বেগম' }, '2.2.2.2')));
  check('বাবা+দাদি মিশ্র → VERIFICATION_FAILED', mixed.includes('VERIFICATION_FAILED'));
  check('ব্যর্থ হলে অ্যাকাউন্ট তৈরি হয়নি', !authUsers['u3@g.com'] && !store.users['uid_u3@g.com']);
  check('ফ্রন্টএন্ড ছাড়া খালি নাম → ব্যর্থ', (await code(fn.registerWithFamily(req({ ...base, email: 'u4@g.com', fatherName: '', motherName: '' }, '3.3.3.3')))).includes('VERIFICATION_FAILED'));
  // rate limit: same IP, different emails
  let last = '';
  for (let i = 0; i < 6; i++) last = await code(fn.registerWithFamily(req({ ...base, email: `r${i}@g.com`, fatherName: 'ভুল নাম', motherName: 'ভুল মা' }, '9.9.9.9')));
  check('৫ বার ভুলের পর Rate Limit', last.startsWith('resource-exhausted'));
  check('Rate limit হলে সঠিক নামেও ব্লক (ঐ IP)', (await code(fn.registerWithFamily(req({ ...base, email: 'u5@g.com', fatherName: 'তোজাম্মেল শাহ', motherName: 'ফাতেমা খাতুন' }, '9.9.9.9')))).startsWith('resource-exhausted'));
  const c = await fn.getSuperAdminContacts(req({}));
  check('Contacts: শুধু সুপার অ্যাডমিন', c.admins.length === 1 && c.admins[0].name === 'মূল সুপার' && c.admins[0].phone === '01711111111');
  check('Contacts: সাধারণ অ্যাডমিন নেই', !JSON.stringify(c).includes('01822222222'));
  check('Contacts: email/uid প্রকাশ হয়নি', !JSON.stringify(c).includes('@') && !JSON.stringify(c).includes('uid'));
  store.users.a.phone = '01999999999';
  const c2 = await fn.getSuperAdminContacts(req({}));
  check('Admin এডিট করলে Contact আপডেট', c2.admins[0].phone === '01999999999');
  check('Super Admin ইমেইল → role=super_admin', await code(fn.registerWithFamily(req({ ...base, email: 'mdmorshalinshah@gmail.com', fatherName: '', motherName: '' }, '4.4.4.4'))) === 'ok' && store.users['uid_mdmorshalinshah@gmail.com'].role === 'super_admin');
  console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
})();
