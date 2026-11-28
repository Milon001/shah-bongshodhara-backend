'use strict';
const { onCall, HttpsError } = require('firebase-functions/v2/https');
const admin = require('firebase-admin');
const crypto = require('crypto');
const { verifyFamily, pickSuperAdmins } = require('./verify');

admin.initializeApp();
const db = admin.firestore();

const SUPER_ADMIN_EMAIL = 'mdmorshalinshah@gmail.com';   // same as index.html
const REGION = 'us-central1';                              // must match FUNCTIONS_REGION in index.html
const MAX_FAILS = 5;                                       // wrong attempts allowed ...
const WINDOW_MS = 30 * 60 * 1000;                          // ... per 30 minutes (per IP and per email)

const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex').slice(0, 40);
const clientIp = (req) =>
  String((req.rawRequest && (req.rawRequest.headers['x-forwarded-for'] || req.rawRequest.ip)) || 'unknown').split(',')[0].trim();

async function readLimit(key) {
  const snap = await db.collection('rateLimits').doc(key).get();
  const d = snap.exists ? snap.data() : null;
  if (!d || Date.now() - d.first > WINDOW_MS) return { count: 0, first: Date.now() };
  return d;
}
async function bumpLimit(key) {
  const cur = await readLimit(key);
  await db.collection('rateLimits').doc(key).set({ count: cur.count + 1, first: cur.first });
}

/** Registration with mandatory server-side family verification. */
exports.registerWithFamily = onCall({ region: REGION }, async (req) => {
  const d = req.data || {};
  const name = String(d.name || '').trim();
  const email = String(d.email || '').trim().toLowerCase();
  const phone = String(d.phone || '').trim();
  const password = String(d.password || '');
  const fatherName = String(d.fatherName || '').trim();
  const motherName = String(d.motherName || '').trim();

  if (!name || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || !phone || password.length < 6)
    throw new HttpsError('invalid-argument', 'সব তথ্য সঠিকভাবে পূরণ করুন (পাসওয়ার্ড কমপক্ষে ৬ অক্ষর)।');

  const ipKey = 'ip_' + sha(clientIp(req)), mailKey = 'mail_' + sha(email);
  const [ipL, mailL] = await Promise.all([readLimit(ipKey), readLimit(mailKey)]);
  if (ipL.count >= MAX_FAILS || mailL.count >= MAX_FAILS)
    throw new HttpsError('resource-exhausted', 'অনেকবার ভুল চেষ্টা হয়েছে। ৩০ মিনিট পরে আবার চেষ্টা করুন অথবা সুপার অ্যাডমিনের সঙ্গে যোগাযোগ করুন।');

  // Duplicate Gmail
  try { await admin.auth().getUserByEmail(email); throw new HttpsError('already-exists', 'এই জিমেইল দিয়ে আগেই অ্যাকাউন্ট খোলা হয়েছে।'); }
  catch (e) { if (e instanceof HttpsError) throw e; if (e.code !== 'auth/user-not-found') throw new HttpsError('internal', 'সার্ভার ত্রুটি।'); }

  const isSuper = email === SUPER_ADMIN_EMAIL.toLowerCase();
  if (!isSuper) {
    const snap = await db.collection('members').get();
    const members = snap.docs.map(x => ({ id: x.id, ...x.data() }));
    const r = verifyFamily(members, fatherName, motherName);
    if (!r.ok) {
      await Promise.all([bumpLimit(ipKey), bumpLimit(mailKey)]);
      throw new HttpsError('failed-precondition', 'VERIFICATION_FAILED');
    }
  }

  const user = await admin.auth().createUser({ email, password, displayName: name });   // Firebase hashes the password (scrypt)
  await db.collection('users').doc(user.uid).set({
    uid: user.uid, name, email, phone,
    role: isSuper ? 'super_admin' : 'user',
    blocked: false, createdAt: Date.now()
  });
  return { ok: true };
});

/** Public: ONLY name + phone of genuine Super Admins. */
exports.getSuperAdminContacts = onCall({ region: REGION }, async (req) => {
  const key = 'contacts_' + sha(clientIp(req));
  const cur = await readLimit(key);
  if (cur.count >= 60) throw new HttpsError('resource-exhausted', 'কিছুক্ষণ পরে চেষ্টা করুন।');
  await bumpLimit(key);
  const snap = await db.collection('users').get();
  return { admins: pickSuperAdmins(snap.docs.map(x => x.data()), SUPER_ADMIN_EMAIL) };
});
