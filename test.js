'use strict';
const assert = require('assert');
const { verifyFamily, pickSuperAdmins } = require('./verify');
const { normalizeName } = require('./nameMatcher');

const members = [
  { id:'sukaru', name:'মোঃ সুকারু শাহ', parentId:null, gender:'male', spouse:'রহিমা বেগম', spouseRelation:'wife' },
  { id:'alauddin', name:'আলাউদ্দিন শাহ', parentId:null, gender:'male', spouse:'', },
  { id:'tozzmel', name:'তোজাম্মেল শাহ', parentId:'sukaru', gender:'male', spouse:'ফাতেমা খাতুন', spouseRelation:'wife' },
  { id:'solimuddi', name:'সলিমুদ্দি শাহ', parentId:'sukaru', gender:'male', spouse:'আয়েশা বেগম', spouseRelation:'wife' },
  { id:'t1', name:'সন্তান ১ (নাম এডিট করুন)', parentId:'tozzmel', gender:'male', spouse:'' },
  { id:'t2', name:'সন্তান ২ (নাম এডিট করুন)', parentId:'tozzmel', gender:'female', spouse:'' },
];
let pass = 0, fail = 0;
const t = (name, got, want) => { try { assert.strictEqual(got, want); pass++; console.log('PASS', name); } catch { fail++; console.log('FAIL', name, '→ got', got); } };
const ok = (f, m) => verifyFamily(members, f, m).ok;

t('1 বাবা+মা সঠিক', ok('তোজাম্মেল শাহ','ফাতেমা খাতুন'), true);
t('2 দাদা+দাদি সঠিক', ok('মোঃ সুকারু শাহ','রহিমা বেগম'), true);
t('3 বাবা+দাদি মেশানো', ok('তোজাম্মেল শাহ','রহিমা বেগম'), false);
t('4 দাদা+মা মেশানো', ok('সুকারু শাহ','ফাতেমা খাতুন'), false);
t('5 একটি সঠিক একটি ভুল', ok('তোজাম্মেল শাহ','সালমা বেগম'), false);
t('5b অন্য পরিবারের বাবা+মা মেশানো', ok('তোজাম্মেল শাহ','আয়েশা বেগম'), false);
t('6 মাঝের অংশ (জাম্মেল)', ok('জাম্মেল','ফাতেমা'), true);
t('6b মাঝের অংশ (কারু)', ok('কারু','রহিমা'), true);
t('7a বানান ভুল তজাম্মেল/ফাতিমা', ok('তজাম্মেল শাহ','ফাতিমা খাতুন'), true);
t('7b ইংরেজি', ok('Tozammel Shah','Fatema Khatun'), true);
t('7c Md prefix + English', ok('Md. Sukaru Shah','Rahima Begum'), true);
t('7d সুকারু→সুকারুর/ছোট ভুল', ok('সুকারু শা','রাহিমা বেগম'), true);
t('prefix-only ব্যর্থ', ok('মোঃ','মোঃ'), false);
t('Md only ব্যর্থ', ok('Md','Mohammad'), false);
t('শুধু পদবি শাহ+বেগম ব্যর্থ', ok('শাহ','বেগম'), false);
t('২ অক্ষর ব্যর্থ', ok('শা','বে'), false);
t('placeholder নাম দিয়ে ব্যর্থ', ok('সন্তান ১','সন্তান ২'), false);
t('খালি ব্যর্থ', ok('',''), false);
t('সম্পূর্ণ ভুল নাম ব্যর্থ', ok('রহমত উল্লাহ','জমিলা'), false);
t('normalize: prefix বাদ', normalizeName('মোঃ সুকারু শাহ').tokens.length, 2);

const users = [
  { name:'মূল সুপার', role:'super_admin', phone:'01711111111', email:'a@x.com' },
  { name:'সাধারণ অ্যাডমিন', role:'admin', phone:'01822222222', email:'b@x.com' },
  { name:'ইউজার', role:'user', phone:'01933333333', email:'c@x.com' },
  { name:'ব্লকড সুপার', role:'super_admin', phone:'01544444444', blocked:true },
  { name:'নম্বরহীন সুপার', role:'superadmin', phone:'' },
  { name:'ইমেইলে সুপার', role:'user', phone:'01655555555', email:'Boss@X.com' },
];
const sa = pickSuperAdmins(users, 'boss@x.com');
t('9 সুপার অ্যাডমিন সংখ্যা', sa.length, 2);
t('9b নাম+নম্বর সঠিক', sa[0].name + sa[0].phone, 'মূল সুপার01711111111');
t('10 সাধারণ অ্যাডমিন নেই', sa.some(u => u.phone === '01822222222'), false);
t('10b ইউজার নেই', sa.some(u => u.phone === '01933333333'), false);
t('শুধু name/phone ফেরত', Object.keys(sa[0]).sort().join(), 'name,phone');
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
