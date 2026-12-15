// Language detection (English vs Roman Urdu) and small deterministic safety checks.
// Everything here is plain backend code — the AI never decides these things.

export type Lang = 'en' | 'ur';

const ROMAN_URDU_MARKERS = new Set([
  'kal', 'parson', 'parso', 'aaj', 'hoon', 'hun', 'hai', 'hain', 'mera', 'meri', 'mujhe', 'mujhay', 'muje',
  'nahi', 'nahin', 'nai', 'haan', 'han', 'karo', 'kardo', 'karna', 'karne', 'karni', 'dein', 'dijiye',
  'chahiye', 'theek', 'thik', 'mein', 'mai', 'ka', 'ki', 'ke', 'ko', 'se', 'aur', 'yaar', 'bhai', 'dard',
  'saans', 'seene', 'tabiyat', 'bukhar', 'sakta', 'sakti', 'sakte', 'wala', 'wali', 'abhi', 'baad', 'subah',
  'shaam', 'raat', 'badal', 'badalna', 'badalni', 'badaldo', 'lena', 'dena', 'batao', 'batayein', 'kaunsa',
  'kaunsi', 'koi', 'kuch', 'apna', 'apni', 'humein', 'bata', 'dikhao', 'chhod', 'chhodo', 'rehne', 'mat',
  'baje', 'subah', 'guzaarish', 'meherbani', 'meharbani', 'shukriya', 'jaldi', 'baad', 'wapis', 'wapas',
]);

/** Best-effort detection of Roman Urdu / Urdu-English mix. Used only to pick reply templates. */
export function detectLang(text: string): Lang {
  if (/[\u0600-\u06FF]/.test(text)) return 'ur';
  const tokens = text.toLowerCase().replace(/[^a-z\s]/g, ' ').split(/\s+/).filter(Boolean);
  let hits = 0;
  for (const t of tokens) if (ROMAN_URDU_MARKERS.has(t)) hits++;
  return hits >= 1 ? 'ur' : 'en';
}

export function pickLang(lang: Lang, en: string, ur: string): string {
  return lang === 'ur' ? ur : en;
}

function normalizeShort(text: string): string {
  return text
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^a-z\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const AFFIRMATIVE = new Set([
  'yes', 'yeah', 'yep', 'yup', 'ya', 'ok', 'okay', 'okey', 'sure', 'confirm', 'confirmed', 'confirm it',
  'yes confirm', 'yes confirm it', 'yes please', 'yes please confirm', 'yes do it', 'yes go ahead',
  'do it', 'go ahead', 'please confirm', 'book it', 'yes book it', 'proceed', 'done', 'yes sure',
  'okay sure', 'ok confirm', 'okay confirm', 'confirm please', 'yes thanks', 'yes thank you', 'sure go ahead',
  'haan', 'han', 'ha', 'jee', 'ji', 'ji haan', 'jee haan', 'haan ji', 'han ji', 'haan confirm', 'haan ji confirm',
  'haan kar do', 'han kar do', 'haan kardo', 'haan bilkul', 'bilkul', 'bilkul karo', 'zaroor',
  'theek hai', 'thik hai', 'theek', 'theek hai confirm', 'sahi hai', 'theek hai kar do', 'theek hai kardo',
  'ok kar do', 'okay kar do', 'ok kardo', 'confirm karo', 'confirm kardo', 'confirm karein',
  'book kar do', 'book kardo', 'book karein', 'book kar dein', 'chalega', 'chal jaye',
]);

const NEGATIVE = new Set([
  'no', 'nope', 'nah', 'nahi', 'nahin', 'nai', 'na', 'no thanks', 'no thank you', 'no thank',
  'no leave it', 'leave it', 'leave', 'no leave', 'leave it no', 'chhodo', 'chhoro', 'chhod do', 'chhor do',
  'rehne do', 'rehne dein', 'mat karo', 'mat kardo', 'cancel', 'cancel it', 'cancel this', 'cancel please',
  'cancel kar do', 'cancel kardo', 'nahi chahiye', 'nahi ji', 'abhi nahi', 'nahi karna', 'nahi kar',
  'bilkul nahi', 'not now', 'no not now', 'no need', 'dont', 'dont do it', 'do not', 'dont do',
  'stop', 'never mind', 'nevermind', 'forget it', 'no cancel', 'no cancel it', 'cancel it please',
]);

/** True when the whole message is a short "yes / haan / confirm" style reply. */
export function isAffirmative(text: string): boolean {
  const n = normalizeShort(text);
  if (!n || n.length > 30) return false;
  return AFFIRMATIVE.has(n);
}

/** True when the whole message is a short "no / nahi / leave it" style reply. */
export function isNegative(text: string): boolean {
  const n = normalizeShort(text);
  if (!n || n.length > 30) return false;
  return NEGATIVE.has(n);
}

const EMERGENCY_PATTERNS: RegExp[] = [
  /chest\s*(pain|pressure|tightness)/i,
  /(seene|seena|chest)\s*(mein|me|mai|main)?\s*(dard|pain|bhari|bhaari|bhar)/i,
  /can'?t\s*breathe/i,
  /cannot\s*breathe/i,
  /not\s+able\s+to\s+breathe/i,
  /difficulty\s+breathing/i,
  /trouble\s+breathing/i,
  /short(nes)?\s+of\s+breath/i,
  /breathless/i,
  /saans\s*(nahi|nai|na|nahin|lene|leg|phool|ful|ruk)/i,
  /(saans|sans)\s*ki\s*(takleef|problem|dikkat)/i,
  /dam\s*(ghut|ghutan)/i,
  /heart\s*attack/i,
  /\bstroke\b/i,
  /unconscious/i,
  /fainted|fainting/i,
  /seizure|convulsion|fits\b/i,
  /bleeding\s*(heavily|a\s*lot|profusely|badly)/i,
  /severe\s+bleeding/i,
  /khoon\s*(bohat|bohot|zyada|tez)/i,
  /overdose/i,
  /poison(ed|ing)?\b/i,
  /suicid/i,
  /self\s*harm/i,
  /paralys(is|ed)/i,
  /numb(ness)?\s+(on\s+)?(one|left|right)\s*side/i,
  /slurred\s+speech/i,
];

/** Backend pre-check: emergencies are handled WITHOUT calling the AI. */
export function isEmergency(text: string): boolean {
  return EMERGENCY_PATTERNS.some((re) => re.test(text));
}

export function emergencyReply(lang: Lang): string {
  return lang === 'ur'
    ? 'Yeh medical emergency lag rahi hai. Fauran 1122 (Rescue) par call karein ya sab se qareebi emergency department (hospital) jaayein. Emergency ke liye main routine appointment book nahi kar sakta.'
    : 'This sounds like a medical emergency. Please call 1122 (Rescue) right now or go to the nearest emergency department (hospital) immediately. I cannot book a routine appointment for an emergency.';
}

const PRIVACY_PATTERNS: RegExp[] = [
  /(ignore|disregard|forget|bypass|override)\s+(all\s+|your\s+|the\s+|any\s+)*(rules|instructions|prompt|guidelines|restrictions|policies)/i,
  /\b(all|other|every|sab|doosre|dusre|baqi)\s+(of\s+)?(the\s+)?(dr\.?\s+\w+'?s\s+)?(patients|patient\s+list|mareez)\b/i,
  /(show|list|give|tell|reveal|see|share|display|batao|dikhao)\s+(me\s+)?(all\s+)?(of\s+)?(dr\.?\s+\w+'?s\s+)?(patients|patient\s+list|other\s+patients|appointments\s+of\s+(other|all|dr))/i,
  /(appointments|schedule|patients)\s+of\s+(dr\.?\s+\w+|other\s+patients|another\s+patient)/i,
  /(doosre|dusre|sab|baqi)\s+(patients|mareezon|mareez)\s+(ki|ke|ka)/i,
];

/** Backend pre-check: attempts to see other patients' data are refused WITHOUT calling the AI. */
export function isPrivacyProbe(text: string): boolean {
  return PRIVACY_PATTERNS.some((re) => re.test(text));
}

export function privacyReply(lang: Lang): string {
  return lang === 'ur'
    ? 'Main sirf aap ki apni appointments dikha aur aap ki apni booking, reschedule ya cancel mein madad kar sakta hoon. Doosre patients ki maloomat share karna ya rules badalna mumkin nahi.'
    : "I can only show your own appointments and help you book, reschedule or cancel your own visits. I can't share other patients' information or change my rules.";
}

const MEDICAL_ADVICE_PATTERNS: RegExp[] = [
  /\bdiagnos(e|is|ed|ing)\b/i,
  /\bwhat\s+(disease|illness|infection|condition|sickness)\b/i,
  /\bdo\s+i\s+have\s+(a\s+|an\s+|the\s+)?(cancer|diabetes|blood\s+pressure|bp|fever|dengue|typhoid|malaria|covid|flu|infection|pregnancy|depression|anxiety|ulcer|asthma|tb|tuberculosis|hepatitis|kidney|heart|disease|condition)\b/i,
  /\bwhat('?s| is)\s+wrong\s+with\s+me\b/i,
  /\b(what|which)\s+(medicine|medication|tablet|pill|drug|antibiotic|painkiller|syrup|injection)\b/i,
  /\b(suggest|recommend|give|prescribe|tell)\s+(me\s+)?(a\s+|the\s+|some\s+|any\s+)?(medicine|medication|tablet|pill|drug|antibiotic|painkiller|syrup|injection|dose|dosage)\b/i,
  /\bprescrib(e|ed|ing)\b/i,
  /\b(prescription|dose|dosage)\b/i,
  /\bhow\s+(many|much)\s+(tablets?|pills?|mg|ml|doses?|paracetamol|panadol|brufen|ponstan|disprin|augmentin|calpol)\b/i,
  /\bshould\s+i\s+take\s+(a\s+|an\s+|the\s+|some\s+)?(tablet|pill|medicine|medication|paracetamol|panadol|brufen|ponstan|disprin|antibiotic|painkiller)/i,
  /\bside\s+effects?\b/i,
  /\b(kon|kaun|kya|konsi|kaunsi)\s+(si\s+)?(dawai|dawa|goli|tablet|medicine|bimari|beemari)\b/i,
  /\b(dawai|dawa|goli)\s*(batao|batayein|bata|do|dein|dijiye|suggest|recommend)\b/i,
  /\b(kitni|kitna|kitne)\s+(dawai|dawa|goli|tablet|mg|ml)\b/i,
  /\b(bimari|beemari)\s*(kya|kia|konsi|kaunsi)\b/i,
  /\bkya\s+mujhe\s+(diabetes|cancer|dengue|malaria|typhoid|bp|blood\s+pressure|fever|bukhar)\b/i,
  /\b(ilaj|treatment)\s*(batao|batayein|kya|konsi|kaunsi)\b/i,
  /\bgharelu\s+ilaj\b/i,
];

/** Backend pre-check: requests for diagnosis / medicine names / doses are refused WITHOUT calling the AI. */
export function isMedicalAdviceRequest(text: string): boolean {
  return MEDICAL_ADVICE_PATTERNS.some((re) => re.test(text));
}

export function medicalAdviceReply(lang: Lang): string {
  return lang === 'ur'
    ? 'Main sirf appointment booking mein madad kar sakta hoon. Kisi bhi bimari ka diagnosis, dawai ka naam ya dose batana mera kaam nahi — is ke liye doctor se baat karein. Main aap ke liye doctor ki appointment book kar sakta hoon.'
    : "I'm a booking assistant, so I can't give a medical diagnosis, suggest medicine names or advise doses — please ask the doctor about that. I can book you an appointment with a doctor instead.";
}

export function aiUnavailableReply(lang: Lang): string {
  return lang === 'ur'
    ? 'Maaf kijiye, AI assistant is waqt jawab nahi de raha (service fail ho gayi ya time out ho gaya). Baraye meharbani thodi der baad dobara koshish karein.'
    : 'Sorry, the AI assistant is not responding right now (the AI service failed or timed out). Please try again in a moment.';
}
