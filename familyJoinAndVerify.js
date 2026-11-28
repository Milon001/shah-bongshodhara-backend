const admin = require('firebase-admin');

// বাংলা ও ইংরেজি নাম ক্লিন ও নরমালাইজ করা (টাইটেল বাদ দিয়ে)
function cleanName(str) {
  if (!str) return '';
  return String(str)
    .toLowerCase()
    .replace(/\b(md|mohammad|muhammad|mst|mrs|mr|shah|begum|khatun|akter|islam|hossain|uddin|মোঃ|মো:|মোহাম্মদ|মোছাঃ|মোছা:|শাহ|বেগম|খাতুন|আক্তার|ইসলাম|হোসেন|উদ্দিন)\b/gi, '')
    .replace(/[^a-z\u0980-\u09FF\s]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

// ২টি নাম আংশিক বা পূর্ণভাবে মেলে কি না চেক (কমপক্ষে ৩ অক্ষর)
function isNameMatch(inputName, dbName) {
  const a = cleanName(inputName);
  const b = cleanName(dbName);
  if (a.length < 3 || b.length < 3) return false;
  return b.includes(a) || a.includes(b);
}

// ১. পিতা-মাতা ও দাদা-দাদির নাম মিলিয়ে নতুন সদস্য যুক্ত করা
async function handleJoinFamilyMember(req, res) {
  try {
    const {
      fullName,
      fatherName,
      motherName,
      grandFatherName,
      grandMotherName,
      childOrder,      // কত নম্বর সন্তান (যেমন: 1, 2, 3...)
      birthYear,
      gender,
      docNumber,       // ঐচ্ছিক (NID বা জন্ম নিবন্ধন নম্বর)
      joinMethod       // 'scan' বা 'manual'
    } = req.body;

    if (!fullName || fullName.trim().length < 2) {
      return res.status(400).json({ success: false, message: 'আপনার বা নতুন সদস্যের সঠিক নাম লিখুন।' });
    }
    if (!fatherName || !motherName || !grandFatherName || !grandMotherName) {
      return res.status(400).json({
        success: false,
        message: 'পিতা, মাতা, দাদা এবং দাদি—সবার নাম পূরণ করা আবশ্যক।'
      });
    }

    const db = admin.firestore();
    const snap = await db.collection('members').get();
    const members = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    const memberMap = Object.fromEntries(members.map(m => [m.id, m]));

    // বংশতালিকায় এমন পিতা-মাতা খোঁজা যাদের বাবা-মা (অর্থাৎ নতুন সদস্যের দাদা-দাদি) মিলে যায়
    let matchedParent = null;

    for (const candidateParent of members) {
      // পিতা ও মাতার নাম মিলছে কি না (বংশের সদস্য এবং তার স্বামী/স্ত্রী)
      const spouseName = candidateParent.spouseName || (candidateParent.spouse && candidateParent.spouse.name) || '';
      const pairMatch =
        (isNameMatch(fatherName, candidateParent.name) && isNameMatch(motherName, spouseName)) ||
        (isNameMatch(motherName, candidateParent.name) && isNameMatch(fatherName, spouseName));

      if (!pairMatch) continue;

      // দাদা ও দাদির নাম মিলছে কি না (candidateParent-এর পিতা-মাতা)
      const grandParent = candidateParent.parentId ? memberMap[candidateParent.parentId] : null;
      if (grandParent) {
        const gmName = grandParent.spouseName || (grandParent.spouse && grandParent.spouse.name) || '';
        const grandPairMatch =
          (isNameMatch(grandFatherName, grandParent.name) && isNameMatch(grandMotherName, gmName)) ||
          (isNameMatch(grandMotherName, grandParent.name) && isNameMatch(grandFatherName, gmName));

        if (grandPairMatch) {
          matchedParent = candidateParent;
          break;
        }
      }
    }

    if (!matchedParent) {
      return res.status(404).json({
        success: false,
        message: 'আপনার দেওয়া পিতা-মাতা এবং দাদা-দাদির নামের সাথে বংশতালিকার তথ্য মেলেনি। বানান যাচাই করুন অথবা সুপার অ্যাডমিনের সাথে যোগাযোগ করুন।'
      });
    }

    // ডুপ্লিকেট চেক (একই বাবা-মায়ের অধীনে একই নাম ইতিমধ্যে আছে কি না)
    const alreadyExists = members.find(
      m => m.parentId === matchedParent.id && isNameMatch(fullName, m.name)
    );
    if (alreadyExists) {
      return res.status(409).json({
        success: false,
        message: `"${alreadyExists.name}" ইতিমধ্যে ${matchedParent.name}-এর সন্তান হিসেবে বংশতালিকায় যুক্ত আছেন (সদস্য নং: ${alreadyExists.memberNumber || 'N/A'})।`
      });
    }

    // নতুন মেম্বার নম্বর তৈরি
    let maxNum = 0;
    members.forEach(m => {
      const n = parseInt(String(m.memberNumber || '0').replace(/\D/g, ''), 10);
      if (!isNaN(n) && n > maxNum) maxNum = n;
    });
    const nextMemberNumber = String(maxNum + 1).padStart(3, '0');
    const parentGen = parseInt(matchedParent.generation || 1, 10);

    const newMemberData = {
      name: fullName.trim(),
      memberNumber: nextMemberNumber,
      parentId: matchedParent.id,
      generation: parentGen + 1,
      childOrder: parseInt(childOrder, 10) || 1,
      gender: gender || 'male',
      birthYear: birthYear ? String(birthYear).trim() : '',
      maritalStatus: 'Unmarried',
      docNumber: docNumber ? String(docNumber).trim() : '',
      joinMethod: joinMethod || 'manual',
      createdAt: admin.firestore.FieldValue.serverTimestamp()
    };

    const created = await db.collection('members').add(newMemberData);

    return res.status(201).json({
      success: true,
      message: `অভিনন্দন! "${fullName.trim()}" সফলভাবে ${matchedParent.name}-এর ${childOrder} নম্বর সন্তান হিসেবে বংশতালিকায় যুক্ত হয়েছেন (সদস্য নং: ${nextMemberNumber})।`,
      memberId: created.id,
      memberNumber: nextMemberNumber
    });
  } catch (err) {
    console.error('Join Family Error:', err);
    return res.status(500).json({ success: false, message: 'সার্ভারে সমস্যা হয়েছে। আবার চেষ্টা করুন।' });
  }
}

// ২. রেজিস্ট্রেশনের জন্য পিতা, মাতা, দাদা, দাদির মধ্যে যেকোনো ২ জনের নাম যাচাই
async function handleVerifyAnyTwoAncestors(req, res) {
  try {
    const { memberName, ancestor1, ancestor2 } = req.body;

    if (!memberName || !ancestor1 || !ancestor2) {
      return res.status(400).json({
        success: false,
        message: 'আপনার নাম এবং পিতা, মাতা, দাদা বা দাদির মধ্যে যেকোনো ২ জনের নাম দিন।'
      });
    }

    const db = admin.firestore();
    const snap = await db.collection('members').get();
    const members = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    const memberMap = Object.fromEntries(members.map(m => [m.id, m]));

    // বংশতালিকায় সদস্যকে খোঁজা
    const selfMember = members.find(m => isNameMatch(memberName, m.name));
    if (!selfMember) {
      return res.status(404).json({
        success: false,
        message: 'বংশতালিকায় আপনার নাম পাওয়া যায়নি। প্রথমে বংশতালিকায় যুক্ত হয়ে নিন।'
      });
    }

    // ওই সদস্যের পিতা, মাতা, দাদা ও দাদির তালিকা সংগ্রহ
    const validAncestors = [];
    const parent = selfMember.parentId ? memberMap[selfMember.parentId] : null;
    if (parent) {
      validAncestors.push(parent.name);
      const pSpouse = parent.spouseName || (parent.spouse && parent.spouse.name);
      if (pSpouse) validAncestors.push(pSpouse);

      const grandParent = parent.parentId ? memberMap[parent.parentId] : null;
      if (grandParent) {
        validAncestors.push(grandParent.name);
        const gpSpouse = grandParent.spouseName || (grandParent.spouse && grandParent.spouse.name);
        if (gpSpouse) validAncestors.push(gpSpouse);
      }
    }

    // ইনপুট দেওয়া ২টি নামই validAncestors তালিকায় আছে কি না এবং আলাদা ২ জন ব্যক্তি কি না
    const match1 = validAncestors.find(name => isNameMatch(ancestor1, name));
    const match2 = validAncestors.find(name => name !== match1 && isNameMatch(ancestor2, name));

    if (!match1 || !match2) {
      return res.status(403).json({
        success: false,
        message: 'আপনার দেওয়া পিতা, মাতা, দাদা বা দাদির ২টি নামের সাথে বংশতালিকার তথ্য মেলেনি।'
      });
    }

    return res.status(200).json({
      success: true,
      message: 'পরিচয় যাচাই সফল হয়েছে! এখন আপনি রেজিস্ট্রেশন করে নিজের তথ্য আপডেট করতে পারবেন।',
      linkedMemberId: selfMember.id
    });
  } catch (err) {
    console.error('Verify Ancestors Error:', err);
    return res.status(500).json({ success: false, message: 'যাচাই করতে সমস্যা হয়েছে।' });
  }
}

module.exports = { handleJoinFamilyMember, handleVerifyAnyTwoAncestors };
