'use strict';
const { nameScore, THRESHOLD } = require('./nameMatcher');

const clean = (s) => String(s || '').trim();

/** Build list of couples (husband, wife) from the family-tree members. */
function buildCouples(members) {
  const hasChild = new Set(members.filter(m => m.parentId).map(m => m.parentId));
  const couples = [];
  for (const m of members) {
    const spouse = clean(m.spouse);
    if (!spouse) continue;
    const isHusbandSide = m.spouseRelation === 'husband' ? false
      : m.spouseRelation === 'wife' ? true
      : m.gender !== 'female';
    couples.push({
      memberId: m.id,
      husband: isHusbandSide ? clean(m.name) : spouse,
      wife: isHusbandSide ? spouse : clean(m.name),
      hasChild: hasChild.has(m.id)
    });
  }
  return couples;
}

/**
 * Both names must match the SAME couple (father+mother of one member, or
 * grandfather+grandmother of one branch). Mixed pairs never match.
 */
function verifyFamily(members, fatherInput, motherInput) {
  const f = clean(fatherInput), m = clean(motherInput);
  if (!f || !m) return { ok: false, reason: 'missing' };
  let best = null;
  for (const c of buildCouples(members)) {
    const sF = nameScore(f, c.husband);
    const sM = nameScore(m, c.wife);
    const s = Math.min(sF, sM);
    if (s >= THRESHOLD && (!best || s > best.score)) best = { score: s, memberId: c.memberId };
  }
  return best ? { ok: true, memberId: best.memberId, score: best.score } : { ok: false, reason: 'nomatch' };
}

/** Only genuine super admins; returns ONLY name + phone. */
function pickSuperAdmins(users, superEmail) {
  const se = clean(superEmail).toLowerCase();
  return users
    .filter(u => u && u.blocked !== true &&
      (u.role === 'super_admin' || u.role === 'superadmin' || (se && clean(u.email).toLowerCase() === se)))
    .map(u => ({ name: clean(u.name) || 'সুপার অ্যাডমিন', phone: clean(u.phone || u.mobile) }))
    .filter(u => u.phone);
}

module.exports = { verifyFamily, buildCouples, pickSuperAdmins };
