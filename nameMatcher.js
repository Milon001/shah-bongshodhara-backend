'use strict';
/**
 * Smart Name Matcher (Bangla + English) — shared by Cloud Function and tests.
 * Pure functions, no dependencies.
 */

const PREFIXES = [
  'mohammad','mohammed','muhammad','mohamad','mohd','md',
  'মোহাম্মদ','মুহাম্মদ','মোঃ','মো','মুহম্মদ'
];

const PLACEHOLDER_RE = /নাম\s*এডিট|সন্তান\s*[০-৯0-9]/;

// Bangla -> Latin phonetic skeleton (approximate; vowel signs reduced so spelling variants collapse)
const BN_MAP = {
  'অ':'o','আ':'a','ই':'i','ঈ':'i','উ':'u','ঊ':'u','ঋ':'ri','এ':'e','ঐ':'oi','ও':'o','ঔ':'ou',
  'ক':'k','খ':'k','গ':'g','ঘ':'g','ঙ':'n','চ':'c','ছ':'c','জ':'j','ঝ':'j','ঞ':'n',
  'ট':'t','ঠ':'t','ড':'d','ঢ':'d','ণ':'n','ত':'t','থ':'t','দ':'d','ধ':'d','ন':'n',
  'প':'p','ফ':'f','ব':'b','ভ':'b','ম':'m','য':'j','র':'r','ল':'l','শ':'s','ষ':'s','স':'s','হ':'h',
  'ড়':'r','ঢ়':'r','য়':'y','ৎ':'t','ং':'n','ঁ':'','ঃ':'',
  'া':'a','ি':'i','ী':'i','ু':'u','ূ':'u','ৃ':'ri','ে':'e','ৈ':'oi','ো':'o','ৌ':'ou',
  '্':'','়':'','ৗ':''
};
const BN_DIGITS = '০১২৩৪৫৬৭৮৯';

function stripPrefixes(tokens) {
  const set = new Set(PREFIXES);
  const out = tokens.filter(t => !set.has(t.replace(/\.$/, '')));
  return out;
}

function toLatinSkeleton(str) {
  let s = String(str || '').normalize('NFC').toLowerCase();
  s = s.replace(/[০-৯]/g, d => String(BN_DIGITS.indexOf(d)));
  // combine nukta forms
  s = s.replace(/ড়/g, 'ড়').replace(/ঢ়/g, 'ঢ়').replace(/য়/g, 'য়');
  let out = '';
  for (const ch of s) {
    if (BN_MAP[ch] !== undefined) out += BN_MAP[ch];
    else if (/[a-z]/.test(ch)) out += ch;
  }
  // English / romanised spelling variants collapse
  out = out
    .replace(/ph/g, 'f').replace(/sh|ch/g, 's').replace(/th|dh|kh|gh|bh/g, m => m[0])
    .replace(/w/g, 'o').replace(/v/g, 'b').replace(/z/g, 'j').replace(/q/g, 'k').replace(/x/g, 'ks')
    .replace(/y/g, 'i').replace(/[aeiou]+/g, v => v[0]) // squash vowel runs
    .replace(/(.)\1+/g, '$1');
  // drop vowels except leading one -> consonant skeleton, tolerant to kar/spelling differences
  out = out.replace(/(?!^)[aeiou]/g, '');
  return out;
}

/** Normalise a raw name: returns { tokens, joined, skeleton } or null if unusable. */
function normalizeName(raw) {
  let s = String(raw || '').normalize('NFC').replace(/[.,;:()\-_/\\'"`]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!s || PLACEHOLDER_RE.test(s)) return null;
  const tokens = stripPrefixes(s.toLowerCase().split(' ').filter(Boolean));
  const joined = tokens.join('');
  const meaningful = joined.replace(/[^a-z\u0980-\u09FF]/g, '');
  if (meaningful.length < 3) return null;     // prefix-only / too short → rejected
  const skeleton = toLatinSkeleton(tokens.join(' '));
  if (skeleton.replace(/[^a-z]/g, '').length < 2) return null;
  return {
    tokens,
    joined: meaningful,
    skeleton,
    skeletonTokens: tokens.map(toLatinSkeleton).filter(t => t.length > 0)
  };
}

function levenshtein(a, b) {
  if (a === b) return 0;
  const m = a.length, n = b.length;
  if (!m) return n; if (!n) return m;
  let prev = Array.from({ length: n + 1 }, (_, i) => i);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[n];
}

function sim(a, b) {
  const L = Math.max(a.length, b.length);
  return L ? 1 - levenshtein(a, b) / L : 0;
}

// Very common family words: they alone must NOT approve anybody.
const COMMON_WORDS = new Set(['shah','sah','saha','khan','miah','mia','mian','begum','khatun','akter','akhter','bibi','bani','nesa','uddin','uddi','ullah','ali','hossain','islam','rahman','sheikh','sk',
  'শাহ','খান','মিয়া','বেগম','খাতুন','আক্তার','বিবি','উদ্দিন','উদ্দি','উল্লাহ','আলী','হোসেন','ইসলাম','রহমান','শেখ']);
const COMMON_SKELETONS = new Set([...COMMON_WORDS].map(toLatinSkeleton));

/**
 * Returns score 0..1. Requires that at least one NON-common token (or full-string)
 * agrees, so "শাহ" / "Khan" alone can never approve someone.
 */
function nameScore(inputRaw, storedRaw) {
  const a = normalizeName(inputRaw), b = normalizeName(storedRaw);
  if (!a || !b) return 0;
  if (a.skeleton.replace(/ /g, '') === b.skeleton.replace(/ /g, '')) return 1;

  const strongA = a.skeletonTokens.filter(t => !COMMON_SKELETONS.has(t) && t.length >= 2);
  const strongB = b.skeletonTokens.filter(t => !COMMON_SKELETONS.has(t) && t.length >= 2);

  const sa = a.skeletonTokens.join(''), sb = b.skeletonTokens.join('');
  const sStrongA = strongA.join(''), sStrongB = strongB.join('');

  let best = 0;
  // 1) whole-name similarity (typos)
  best = Math.max(best, sim(sa, sb));
  // 2) token to token (middle part of name may match)
  for (const x of strongA) for (const y of strongB) {
    if (x.length >= 2 && y.length >= 2) {
      const s = sim(x, y);
      if (s > best) best = Math.max(best, s * 0.97);
    }
  }
  // 3) substring (middle section): the shorter strong string (≥3 skeleton chars OR ≥3 original chars) inside the longer
  const aShort = sStrongA.length <= sStrongB.length;
  const [shortS, longS] = aShort ? [sStrongA, sStrongB] : [sStrongB, sStrongA];
  const shortOrigLen = (aShort ? a : b).joined.length;   // original letters, spaces removed (rule: >= 3)
  if (shortS.length >= 2 && shortOrigLen >= 3 && longS.includes(shortS)) {
    best = Math.max(best, 0.88);
  }
  // Safety: if neither side has any strong token, only an (almost) exact whole-name match counts
  if (!strongA.length || !strongB.length) {
    best = sim(sa, sb) >= 0.92 ? sim(sa, sb) : Math.min(best, 0.5);
  }
  return best;
}

const THRESHOLD = 0.80;
const nameMatches = (input, stored) => nameScore(input, stored) >= THRESHOLD;

module.exports = { normalizeName, nameScore, nameMatches, toLatinSkeleton, THRESHOLD };
