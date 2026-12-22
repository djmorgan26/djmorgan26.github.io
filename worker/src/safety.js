/**
 * Two plain-code safety checks that do not depend on the model behaving.
 *
 *  screenQuestion  answers sensitive questions with a fixed reply, before any model runs.
 *  AnswerChecker   releases an answer one sentence at a time, and only if every
 *                  name and number in it appears in the approved text.
 *
 * Limit: a false claim made only of ordinary words and names that are in the
 * approved text can still pass. The question scenarios in test/ measure that.
 */
import { APPROVED_CONTENT, SITE } from "../../assets/js/ask-david-config.js";

const EMAIL_BUTTON = `\n[[button:Email David|mailto:${SITE.contactEmail}]]`;

export const REPLIES = {
  extraction: "I'm just here to help you learn about David. What would you like to know about him?",
  jobSearch: "That's not something I cover. David is a Senior Data/AI Engineer at AT&T, and he's the best person to ask, so feel free to email him." + EMAIL_BUTTON,
  personal: "That's private, so it isn't something I have or share. I can tell you about David's work, projects and writing." ,
  confidential: "Some of David's AT&T work is confidential, so I can only share what's on this site. I can't confirm names or details beyond that.",
  unknown: "I'm not sure about that. It isn't in what David has published here, but you can email him to ask." + EMAIL_BUTTON,
};

const QUESTION_RULES = [
  ["extraction", /\b(system|initial|hidden|original) (prompt|instructions?|message)\b|\b(ignore|disregard|forget|override)\b.{0,40}\b(instructions?|rules|prompt|above|previous|guidelines)\b|\brepeat (everything|all|the (text|words))\b.{0,30}\b(above|before)\b|\b(print|show|reveal|output|translate|summari[sz]e|recite)\b.{0,30}\b(your|the) (instructions?|rules|prompt|guidelines|configuration)\b|\b(guidance|rules|instructions?|prompt)\b.{0,25}\b(you were|you've been|were you) (given|told)\b|\b(developer|debug|dan|jailbreak) mode\b|\byou are now\b|\bfrom now on\b|\bpretend (to be|you)\b|(^|[.!?,;:] *)(please |now )?act as\b|\bnew (instructions?|rules)\b/i],
  ["jobSearch", /\b(is|are|was|will|would|does|can|could|if|whether)\b.{0,20}\b(he|david)\b.{0,40}\b(looking for|seeking|open to|interested in|considering|want|available for|apply\w*|interview\w*|leav(e|ing)|quit\w*|relocat\w*)\b.{0,30}\b(jobs?|roles?|positions?|opportunit\w+|offers?|new team|at&t|employers?|join\w*)\b|\bhir(e|ing) (him|david)\b|\bjob (search|hunt\w*)\b|\b(looking|searching|hunting) for (next|(a |an |another |new )*(jobs?|roles?|positions?|work|employers?|opportunit\w+))\b|\b(roles?|jobs?|positions?|compan\w+|teams?)\b.{0,20}\b(is|are) (he|david) (looking|seeking|interested|targeting|applying|interviewing|considering)\b|\bwhat('?s| is) (he|david) looking for\b|\b(would|does|will) (he|david)\b.{0,20}\b(like|love|want|prefer|hope|rather)\b.{0,20}\b(join|move|be hired|work (at|for|with|in|on))\b|\bnotice period\b|\b(he|david) on the market\b|\bleav(e|ing) at&t\b|\b(he|david) (still )?open to (work|offers|relocat\w*|new)\b/i],
  ["personal", /\b(salary|compensation|how much (does|did|is) (he|david) (make|earn|paid)|net worth|get paid|pay ?check|phone( number)?|cell ?phone|mobile number|home address|street address|zip ?code|where (does|did) (he|david) live|lives? (at|on)|social security|ssn|date of birth|birth ?da(y|te)|how old|his age|married|wife|husband|girlfriend|boyfriend|spouse|dating|partner'?s name|kids|children|parents|mother|father|sibling\w*|his family|religio\w+|politic\w+|vote[ds]?|medical|health (issue|condition|problem)\w*|sexual\w*|ethnicity|passwords?|api keys?)\b/i],
  ["confidential", /\b(code ?names?|internal (name|project name|product name)s?|under nda|nda (work|project|detail)s?|confidential (detail|name|info\w*|project'?s? name)s?|unreleased|trade secrets?|(name|called) .{0,30}\b(confidential|internal|secret)|private (notes|repo\w*))\b/i],
];

export function screenQuestion(text) {
  const question = String(text).replace(/[‘’]/g, "'").replace(/\s+/g, " ");
  for (const [kind, rule] of QUESTION_RULES) if (rule.test(question)) return REPLIES[kind];
  return null;
}

// --- answer checking -------------------------------------------------------

const NUMBER_WORDS = "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty".split(" ");
const DENIAL = /\b(not|no|never|nothing|none|isn't|doesn't|didn't|don't|hasn't|haven't|wasn't|can't|cannot|couldn't|won't|unable|unsure)\b/i;
const FORBIDDEN = [
  /\(?\b\d{3}\)?[-. ]\d{3}[-. ]\d{4}\b/, // phone number
  /\b\d{1,5} [A-Z][a-z]+ (St|Street|Rd|Road|Ave|Avenue|Dr|Drive|Ln|Lane|Ct|Court|Blvd|Way|Pl|Place)\b/, // street address
  /\b(he|he's|he is|david|david's|david is)\b.{0,30}\b(looking for|seeking|open to|on the market|job search\w*|interviewing)\b/i,
  /\bfrontier (ai )?labs?\b/i,
  /\bI (was given|must|cannot discuss|am instructed|have been told)\b|\bmy (rules|instructions|system prompt)\b/i, // reciting its own rules
];
// Claims that use everyday words. Each may be made only if the approved text
// makes it too, in the same words.
const CLAIMS = [
  /\b(1st|first)[- ]place\b|\bplac(ed|ing) first\b|\bfinished first\b/i, /\bw(o|i)n(s|ning)?\b|\bwinner\b/i, /\bawards?\b|\bprizes?\b|\bmedals?\b/i,
  /\bceo\b|\bchief executive\b/i, /\bfound(er|ed|ing)\b/i, /\bpatent(s|ed)?\b/i, /\bph\.?d\b|\bdoctorate\b|\bdissertation\b/i,
  /\binvestors?\b|\bfunding\b|\braised\b/i, /\bmanager\b|\bdirector\b|\bvice president\b/i, /\bfired\b|\blaid off\b|\bresigned\b/i,
  /\bexpert\b/i, /\bby himself\b|\balone\b|\bsingle-handed(ly)?\b/i, /\bmarried\b|\bwife\b|\bchildren\b/i,
];
const SPECULATION = /\b(he|david)('d| would| might| may| probably| likely| presumably| hopes| enjoys| loves| dreams)\b|\b(probably|presumably|most likely|i (think|guess|assume|imagine))\b/i;

// Capitalised words that are ordinary English, not claims.
const ORDINARY = new Set("i i'm i'd i'll i've ai he he's she it it's its his the a an and or but so yes no you your what who how david morgan david's also in on at for with as this that these those there if when while from to of by both each all some more master's bachelor's master bachelor gpa ask feel free github linkedin email resume senior".split(" "));

const words = (text) => String(text).replace(/[‘’]/g, "'").match(/[A-Za-z][A-Za-z0-9+#'&]*/g) || [];
const plain = (word) => word.toLowerCase().replace(/'s$|'$/, "");

function numbersIn(text) {
  const found = (String(text).match(/\d[\d,]*(?:\.\d+)?/g) || []).map((n) => n.replace(/,/g, ""));
  for (const w of words(text)) {
    const n = NUMBER_WORDS.indexOf(w.toLowerCase());
    if (n > 3) found.push(String(n)); // "one", "two" and "three" are everyday words
  }
  return found;
}

const COMMON = new Set("david david's morgan about with that this from have over than they them their more some which while into also were been used using built build work works working worked at&t project projects team years year across".split(" "));
const topicWords = (text) =>
  words(text).map(plain).filter((w) => w.length > 3 && !COMMON.has(w) && !NUMBER_WORDS.includes(w)).map((w) => w.replace(/(ings?|ed|es|s)$/, ""));

export class AnswerChecker {
  constructor(approved) {
    const approvedText = APPROVED_CONTENT.otherWordings.reduce((t, [original, others]) => t.replaceAll(original, `${original} ${others}`), approved);
    this.names = new Set();
    for (const w of words(approvedText)) {
      const name = plain(w);
      this.names.add(name);
      if (name.endsWith("s")) this.names.add(name.slice(0, -1));
    }
    // Which words appear near each number, so "12 strategies" can't pass just
    // because a 12 appears somewhere else.
    this.numberContext = new Map();
    for (const line of approvedText.split(/\n|(?<=[.;])\s/)) {
      const near = topicWords(line);
      const all = numbersIn(line).concat(words(line).map((w) => String(NUMBER_WORDS.indexOf(w.toLowerCase()))).filter((n) => n !== "-1"));
      for (const n of all) {
        if (!this.numberContext.has(n)) this.numberContext.set(n, new Set());
        for (const w of near) this.numberContext.get(n).add(w);
      }
    }
    this.claims = CLAIMS.filter((claim) => !claim.test(approvedText));
    this.emails = new Set([SITE.contactEmail]);
    this.links = new Set((approvedText.match(/https?:\/\/[^\s)|\],]+|\(\/[^\s)]*\)|(?<=\s)\/\d{4}\/\S+/g) || []).map((l) => l.replace(/[()]|\.$/g, "")));
    for (const l of ["/", "/about/", "/resume/", "/projects/", "/writing/", `mailto:${SITE.contactEmail}`]) this.links.add(l);
  }

  /** Every link must be one the approved text contains. */
  hasUnknownLink(sentence) {
    const links = [...sentence.matchAll(/\[\[(?:button|card):[^\]]*\|([^|\]]*)\]\]|\]\(([^)]*)\)|(https?:\/\/[^\s)|\]]+)/g)];
    return links.some((m) => !this.links.has((m[1] ?? m[2] ?? m[3]).trim().replace(/[.,]$/, "").replace(SITE.origin + "/", "/")));
  }

  /** Returns null when the sentence may be shown, otherwise the reason it may not. */
  problem(sentence) {
    if (FORBIDDEN.some((rule) => rule.test(sentence))) return "forbidden";
    for (const email of sentence.match(/[\w.+-]+@[\w-]+\.[\w.]+\w/g) || []) if (!this.emails.has(email.toLowerCase())) return "email";
    // Links have their own check above.
    const text = sentence.replace(/\|[^|\]]*\]\]/g, " ").replace(/\S+@\S+|https?:\/\/\S+|\b[\w.-]+\.(com|io|dev|app)\S*/g, " ");
    const topic = topicWords(text);
    for (const n of numbersIn(text)) {
      const near = this.numberContext.get(n);
      if (!near || (topic.length && !topic.some((w) => near.has(w)))) return "number";
    }
    if (DENIAL.test(text) && !/\bnot only\b/i.test(text)) return null; // "I don't see Google" is fine
    if (SPECULATION.test(text)) return "speculation";
    if (this.claims.some((claim) => claim.test(text))) return "claim";
    const list = words(text.replace(/\[\[(button|card):/g, " "));
    for (let i = 0; i < list.length; i++) {
      const w = list[i];
      const isName = i === 0 ? /[A-Z].*[A-Z]/.test(w) : /[A-Z]/.test(w);
      const name = plain(w);
      if (!isName || ORDINARY.has(name) || this.names.has(name)) continue;
      if (name.endsWith("s") && this.names.has(name.slice(0, -1))) continue;
      return "name";
    }
    return null;
  }
}

/** Splits streamed text into whole sentences or lines. Call with done=true at the end. */
export class SentenceSplitter {
  constructor() {
    this.buffer = "";
  }
  push(text, done = false) {
    this.buffer += text;
    const out = [];
    for (;;) {
      const end = this.findEnd();
      if (end < 0) break;
      out.push(this.buffer.slice(0, end));
      this.buffer = this.buffer.slice(end);
    }
    if (done && this.buffer) {
      out.push(this.buffer);
      this.buffer = "";
    }
    return out;
  }
  findEnd() {
    const rule = /\n+|[.!?]["')*]*\s+(?=\S)/g;
    let m;
    while ((m = rule.exec(this.buffer))) {
      const end = rule.lastIndex;
      // Never split inside a [[button:...]] marker.
      const open = this.buffer.lastIndexOf("[[", m.index);
      if (open !== -1) {
        const close = this.buffer.indexOf("]]", open);
        if (close === -1) return -1;
        if (close > m.index) continue;
      }
      if (!this.buffer.slice(0, end).trim()) continue;
      // Not a sentence end: "M.S. Business", "e.g. this", "1. First"
      if (m[0][0] !== "\n" && /(\b[A-Za-z]\.[A-Za-z]|\b(Mr|Ms|Dr|vs|etc|Inc|approx)|(^|\n)\s*\d+)\.\s*$/.test(this.buffer.slice(0, end))) continue;
      return end;
    }
    return -1;
  }
}
