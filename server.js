'use strict';

const express = require('express');
const cors = require('cors');
const admin = require('firebase-admin');
const { verifyFamily, pickSuperAdmins } = require('./verify');
const { handleJoinFamilyMember, handleVerifyAnyTwoAncestors } = require('./familyJoinAndVerify');

const SUPER_ADMIN_EMAIL = 'mdmorshalinshah@gmail.com';

if (!admin.apps.length) {
  if (process.env.FIREBASE_SERVICE_ACCOUNT_JSON) {
    const serviceAccount = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT_JSON);
    admin.initializeApp({
      credential: admin.credential.cert(serviceAccount)
    });
  } else {
    admin.initializeApp({
      projectId: process.env.FIREBASE_PROJECT_ID || 'shah-bongshodhara'
    });
  }
}

const db = admin.firestore();
const auth = admin.auth();

const app = express();
app.use(cors({ origin: true }));
app.use(express.json({ limit: '1mb' }));

// Rate limit helper (15 min window, max 5 failed attempts)
async function checkRateLimit(key, recordFailure = false) {
  const safeId = Buffer.from(String(key)).toString('base64').replace(/[/+=]/g, '_').slice(0, 80);
  const ref = db.collection('_rate_limits').doc(safeId);
  const now = Date.now();
  const windowMs = 15 * 60 * 1000;
  const maxFails = 5;

  const snap = await ref.get();
  let state = snap.exists ? snap.data() : { fails: 0, start: now };
  if (now - (state.start || 0) > windowMs) {
    state = { fails: 0, start: now };
  }

  if (!recordFailure) {
    return (state.fails || 0) >= maxFails;
  }

  state.fails = (state.fails || 0) + 1;
  state.updatedAt = now;
  await ref.set(state, { merge: true });
  return state.fails >= maxFails;
}

app.get('/', (req, res) => {
  res.status(200).json({ ok: true, service: 'shah-bongshodhara-backend' });
});

// Super Admin Contact List (ONLY super admins with phone; never regular admins or members)
app.get('/getSuperAdmins', async (req, res) => {
  try {
    const snap = await db.collection('users').get();
    const users = [];
    snap.forEach((doc) => users.push({ id: doc.id, ...doc.data() }));
    const superAdmins = pickSuperAdmins(users, SUPER_ADMIN_EMAIL).map((u) => ({
      ...u,
      roleLabel: 'সুপার অ্যাডমিন'
    }));
    return res.status(200).json({ ok: true, superAdmins });
  } catch (err) {
    console.error('getSuperAdmins error:', err);
    return res.status(500).json({
      ok: false,
      message: 'সুপার অ্যাডমিনদের তথ্য লোড করা যায়নি।'
    });
  }
});

// Smart Family Verification + Registration Endpoint
app.post('/verifyAndRegister', async (req, res) => {
  try {
    const {
      fatherOrGrandfather = '',
      motherOrGrandmother = '',
      email = '',
      password = ''
    } = req.body || {};

    const cleanEmail = String(email).trim().toLowerCase();
    const ip = String(req.headers['x-forwarded-for'] || req.ip || 'unknown').split(',')[0].trim();
    const rateKey = `${ip}_${cleanEmail}`;

    if (await checkRateLimit(rateKey, false)) {
      return res.status(429).json({
        ok: false,
        code: 'RATE_LIMITED',
        message: 'অনেকবার ভুল চেষ্টা করা হয়েছে। অনুগ্রহ করে ১৫ মিনিট পর আবার চেষ্টা করুন।'
      });
    }

    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      return res.status(400).json({ ok: false, message: 'সঠিক জিমেইল ঠিকানা দিন।' });
    }
    if (!password || String(password).length < 6) {
      return res.status(400).json({ ok: false, message: 'পাসওয়ার্ড কমপক্ষে ৬ অক্ষরের হতে হবে।' });
    }

    const membersSnap = await db.collection('members').get();
    const members = [];
    membersSnap.forEach((doc) => members.push({ id: doc.id, ...doc.data() }));

    const result = verifyFamily(members, fatherOrGrandfather, motherOrGrandmother);
    if (!result.ok) {
      await checkRateLimit(rateKey, true);
      return res.status(403).json({
        ok: false,
        code: 'VERIFICATION_FAILED',
        message:
          'আপনার দেওয়া তথ্যের মাধ্যমে আমাদের বংশলতিকার সদস্যদের মধ্যে পরিচয় যাচাই করা সম্ভব হয়নি। আপনি যদি আমাদের পরিবারের সদস্য হন, তাহলে অনুগ্রহ করে নিচের সুপার অ্যাডমিনদের সঙ্গে যোগাযোগ করুন। তাঁরা আপনার পরিচয় যাচাই করে প্রয়োজনীয় সহায়তা করবেন।'
      });
    }

    const role = cleanEmail === SUPER_ADMIN_EMAIL ? 'super_admin' : 'user';
    let userRecord;
    try {
      userRecord = await auth.createUser({
        email: cleanEmail,
        password: String(password),
        displayName: cleanEmail.split('@')[0]
      });
    } catch (authErr) {
      if (authErr.code === 'auth/email-already-exists') {
        return res.status(409).json({
          ok: false,
          code: 'EMAIL_EXISTS',
          message: 'এই জিমেইল দিয়ে আগেই অ্যাকাউন্ট তৈরি করা আছে। অনুগ্রহ করে লগইন করুন।'
        });
      }
      throw authErr;
    }

    await db.collection('users').doc(userRecord.uid).set({
      uid: userRecord.uid,
      name: cleanEmail.split('@')[0],
      email: cleanEmail,
      phone: '',
      role,
      blocked: false,
      verifiedMemberId: result.memberId,
      createdAt: Date.now()
    });

    return res.status(201).json({
      ok: true,
      message: 'পরিচয় যাচাই ও রেজিস্ট্রেশন সফল হয়েছে!'
    });
  } catch (err) {
    console.error('verifyAndRegister error:', err);
    return res.status(500).json({
      ok: false,
      message: 'সার্ভারে সাময়িক সমস্যা হয়েছে। অনুগ্রহ করে কিছুক্ষণ পর আবার চেষ্টা করুন।'
    });
  }
});

// Join Family Member (Scan / Manual + Father/Mother & Grandfather/Grandmother + Child Order)
app.post('/api/join-family', async (req, res) => {
  const ip = String(req.headers['x-forwarded-for'] || req.ip || 'unknown').split(',')[0].trim();
  const rateKey = `join_${ip}`;
  if (await checkRateLimit(rateKey, false)) {
    return res.status(429).json({
      success: false,
      message: 'অনেকবার চেষ্টা করা হয়েছে। অনুগ্রহ করে ১৫ মিনিট পর আবার চেষ্টা করুন।'
    });
  }
  const origStatus = res.status.bind(res);
  res.status = (code) => {
    if (code === 400 || code === 403 || code === 404) {
      checkRateLimit(rateKey, true).catch(() => {});
    }
    return origStatus(code);
  };
  return handleJoinFamilyMember(req, res);
});

// Verify Any Two Ancestors (Father, Mother, Grandfather, Grandmother) Before Registration/Update
app.post('/api/verify-two-ancestors', async (req, res) => {
  const ip = String(req.headers['x-forwarded-for'] || req.ip || 'unknown').split(',')[0].trim();
  const rateKey = `anc2_${ip}`;
  if (await checkRateLimit(rateKey, false)) {
    return res.status(429).json({
      success: false,
      message: 'অনেকবার ভুল চেষ্টা করা হয়েছে। অনুগ্রহ করে ১৫ মিনিট পর আবার চেষ্টা করুন।'
    });
  }
  const origStatus = res.status.bind(res);
  res.status = (code) => {
    if (code === 400 || code === 403 || code === 404) {
      checkRateLimit(rateKey, true).catch(() => {});
    }
    return origStatus(code);
  };
  return handleVerifyAnyTwoAncestors(req, res);
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
});
