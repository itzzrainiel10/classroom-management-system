// Turns pasted text, extracted document text or spreadsheet rows into quiz questions.
// Pure TypeScript (no Deno/Node APIs) so the quiz-import function and the tests share it.
//
// Recognised (in any mix):
//   1. Question text            Q1: …   Question 1. …   (1) …   unnumbered blocks separated by blank lines
//   A. choice   a) choice   (b) choice   A. one  B. two  C. three   (several on one line)
//   *C. correct choice   C. correct choice *   C. choice (correct)   ✓ C. choice
//   Answer: B   Ans: True   Correct answer: Manila   Sagot: Mali
//   (2 pts)  [3 points]  (5 marks)  Points: 2
//   [Essay] (Short answer) (Identification) (T/F) "True or False:" prefix
//   Section headers: "I. Multiple Choice", "Part II – True or False (2 pts each)", "Essay"
//   An "Answer key" section at the end: "1. A  2. B  3. True" or one per line.

export type QType = 'multiple_choice' | 'true_false' | 'modified_true_false' | 'identification' | 'short_answer' | 'enumeration' | 'essay';
/** How identification / short answers are checked. */
export type Check = 'exact' | 'case_sensitive' | 'keywords' | 'manual';
export type ParsedAnswer = { value?: boolean; accepted?: string[]; items?: string[][]; guide?: string; check?: Check };
export type ParsedQuestion = {
  type: QType;
  prompt: string;
  choices: string[];
  /** null when the correct choice could not be found (the instructor must pick it). */
  correct_index: number | null;
  answer: ParsedAnswer;
  points: number;
  /** Where it came from, e.g. "Pasted text, question 3" or "quiz.xlsx, row 4". */
  source: string;
  /** What the instructor should check (missing answer, guessed type…). Empty = looks complete. */
  warnings: string[];
};
export type ParseResult = { questions: ParsedQuestion[]; warnings: string[] };

export const LIMITS = { maxQuestions: 300, maxTextChars: 200_000, maxChoices: 8 };

type RawQ = {
  num: number | null;
  prompt: string;
  choices: string[];
  /** Index of the choice marked correct; -1 when several were marked. */
  marked: number | null;
  answer: string | null;
  typeHint: QType | null;
  points: number | null;
  label: string;
};

/* ---------- small helpers ---------- */

const clean = (s: string) => s.replace(/\s+/g, ' ').trim();
/** Lower-case, no punctuation, single spaces: used to compare prompts, choices and answers. */
export const norm = (s: string) =>
  clean(s.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^\p{L}\p{N}\s]/gu, ' '));

const TYPE_WORDS: [RegExp, QType][] = [
  [/\bmodified\s+true\s*(or|\/|and)?\s*false\b/i, 'modified_true_false'],
  [/\b(true\s*(or|\/|and)\s*false|t\s*\/\s*f|tama\s*o\s*mali)\b/i, 'true_false'],
  [/\b(multiple[\s-]*choices?|mcq|multiple\s*options?)\b/i, 'multiple_choice'],
  [/\b(identification|identify|fill[\s-]*in[\s-]*the[\s-]*blanks?|fill[\s-]*in)\b/i, 'identification'],
  [/\b(short[\s-]*answers?|short[\s-]*response)\b/i, 'short_answer'],
  [/\b(enumeration|enumerate)\b/i, 'enumeration'],
  [/\b(essays?|long[\s-]*answer|explanation)\b/i, 'essay'],
];

export function typeFromWords(s: string): QType | null {
  for (const [re, t] of TYPE_WORDS) if (re.test(s)) return t;
  return null;
}

const TRUE_WORDS = /^(t|true|tama|yes|oo|correct)$/i;
const FALSE_WORDS = /^(f|false|mali|no|hindi|wrong|incorrect)$/i;
const truth = (s: string | null): boolean | null => {
  if (s == null) return null;
  const w = norm(s).split(' ')[0] ?? '';
  if (TRUE_WORDS.test(w)) return true;
  if (FALSE_WORDS.test(w)) return false;
  return null;
};

/** "(2 pts)", "[3 points]", "- 5 marks" at the end or start of a line → [text without it, points]. */
function takePoints(s: string): [string, number | null] {
  const re = /[([{]?\s*(\d{1,3})\s*(?:pts?|points?|marks?|puntos)\.?\s*(?:each)?\s*[)\]}]?/i;
  const m = s.match(re);
  if (!m) return [s, null];
  const n = Number(m[1]);
  if (!(n >= 1 && n <= 100)) return [s, null];
  return [clean(s.replace(m[0], ' ').replace(/[\s:–—-]+$/, '')), n];
}

/** "[Essay]", "(Short answer)", "(T/F)" tags anywhere in the prompt, and "True or False:" prefixes. */
function takeTypeTag(s: string): [string, QType | null] {
  const tag = s.match(/[[(]\s*([^\])]{1,30})\s*[\])]/g) ?? [];
  for (const t of tag) {
    const found = typeFromWords(t) ?? (/^\W*(mc)\W*$/i.test(t) ? 'multiple_choice' : null);
    if (found) return [clean(s.replace(t, ' ')), found];
  }
  const pre = s.match(/^((?:modified\s+)?true\s*(?:or|\/)\s*false|t\s*\/\s*f|essay|identification|short\s*answer)\s*[:.\-–—]\s*/i);
  if (pre) return [clean(s.slice(pre[0].length)), typeFromWords(pre[1])];
  return [s, null];
}

/** Choice text marked correct with *, ✓, (correct), [x] … → [clean text, marked?]. */
function takeMark(s: string): [string, boolean] {
  let marked = false;
  let t = s.replace(/^\s*(\*+|✓|✔|☑|\[x\])\s*/i, () => ((marked = true), ''));
  t = t.replace(/\s*(\*+|✓|✔|☑|\[x\]|\((?:correct|answer|tama|sagot)\))\s*$/i, () => ((marked = true), ''));
  return [clean(t), marked];
}

/* ---------- line patterns ---------- */

const RE_QUESTION = /^(?:q(?:uestion)?\s*|no\.?\s*|item\s*)?\(?(\d{1,3})\s*[.):\]]\s*(.*)$|^(?:q(?:uestion)?)\s*(\d{1,3})\s*[-–—]?\s+(.*)$/i;
const RE_CHOICE = /^(\*?)\(?([a-hA-H])\s*[.):\]]\s*(.*)$/;
const RE_ANSWER = /^(?:correct\s+answer|answer|ans|key|sagot|tamang\s+sagot)\s*[:=.\-–—]\s*(.+)$/i;
const RE_POINTS_LINE = /^(?:points?|pts|score|marks?)\s*[:=]\s*(\d{1,3})\s*$/i;
const RE_KEY_HEADER_START = /^(?:answer\s*keys?|key\s*to\s*corrections?|correct\s*answers|susi\s*sa\s*pagwawasto|mga\s*sagot)\b/i;
/** "Answer Key", "ANSWER KEY / SUGGESTED ANSWERS", "Answers:", "Answer key: 1. A 2. B" (but not "Answer: B"). */
const RE_KEY_HEADER = /^(?:(?:answer\s*keys?|key\s*to\s*corrections?|correct\s*answers|susi\s*sa\s*pagwawasto|mga\s*sagot)\b.{0,120}|answers?\s*[:.]?\s*)$/i;
/** Leading "II.", "Part 3 –", "Test I:", "1.", "A)" on a header line. */
const RE_MARKER = /^(?:(?:part|test|section|set|bahagi)\s*)?\(?(?:[ivxlc]+|\d{1,3}|[a-h])\s*[.:)\]\-–—]\s*|^(?:part|test|section|set|bahagi)\s+(?:[ivxlc]+|\d{1,3})\b\s*/i;

/** Several choices on one line: "A. red  B. blue  C. green". */
function splitInlineChoices(line: string): string[] | null {
  const marks = [...line.matchAll(/(?:^|\s)\(?([a-hA-H])[.)]\s+/g)];
  if (marks.length < 2) return null;
  const letters = marks.map((m) => m[1].toLowerCase());
  // Must be A, B, C… in order to count as choices.
  for (let i = 0; i < letters.length; i++) if (letters[i] !== String.fromCharCode(97 + i)) return null;
  const out: string[] = [];
  for (let i = 0; i < marks.length; i++) {
    const start = (marks[i].index ?? 0) + marks[i][0].length;
    const end = i + 1 < marks.length ? marks[i + 1].index ?? line.length : line.length;
    out.push(line.slice(start, end).trim());
  }
  return out;
}

function isSectionHeader(line: string): { type: QType | null; points: number | null } | null {
  if (line.length > 80 || /\?\s*$/.test(line)) return null;
  const [noPts, points] = takePoints(line);
  const type = typeFromWords(noPts);
  if (!type) return null;
  const marker = noPts.match(RE_MARKER);
  const rest = clean(noPts.replace(RE_MARKER, '').replace(/\b(questions?|items?|test|part|section|directions?|instructions?|each)\b/gi, ' '));
  const words = norm(rest.replace(TYPE_WORDS.find(([, t]) => t === type)![0], ' ')).split(' ').filter(Boolean).length;
  // "1. True or False: Fish swim." is a question; "II. True or False – 2 pts each" is a header.
  // After a question number or choice letter only the bare type name counts as a header.
  const numberedLike = !!marker && /^\(?(\d{1,3}|[a-h])\s*[.):\]]/i.test(noPts) && !/^\(?[ivx]+\s*[.):\]]/i.test(noPts);
  if (numberedLike ? words > 0 : words > 4) return null;
  return { type, points };
}

/**
 * Answer key lines → Map(number → answer text). Understands several per line ("1. A  2. B  3) True"),
 * one per line with or without punctuation ("1 B — Mars", "4 - Manila"), long answers that continue
 * on the next lines, and skips table headings ("No. Answer") and closing notes.
 */
function parseKeyLines(lines: string[]): Map<number, string> {
  const key = new Map<number, string>();
  let cur: number | null = null;
  for (const line of lines) {
    if (/^(?:suggested\s+|grading\s+|teacher'?s?\s+)*notes?\s*[:.]/i.test(line)) break;
    if (/^(?:no\.?|#|item|number|question)\b.{0,30}\b(?:answers?|keys?|responses?)\b/i.test(line) && !/^\d/.test(line)) continue;
    const inline = [...line.matchAll(/(?:^|\s)(\d{1,3})\s*[.):\-–—=]\s*(.+?)(?=\s+\d{1,3}\s*[.):\-–—=]\s|$)/g)];
    if (inline.length >= 2) {
      for (const m of inline) key.set(Number(m[1]), clean(m[2]));
      cur = null;
      continue;
    }
    const one = line.match(/^(\d{1,3})\s*[.):\-–—=]?\s+(.+)$/) ?? line.match(/^(\d{1,3})\s*[.):\-–—=]\s*(.+)$/);
    if (one) {
      cur = Number(one[1]);
      key.set(cur, clean(one[2]));
    } else if (cur != null) {
      key.set(cur, clean(`${key.get(cur)} ${line}`)); // a long answer that wraps onto the next line
    }
  }
  return key;
}

/** Page labels and numbers that PDFs repeat on every page. */
const RE_PAGE_LINE = /^(?:page\s+\d{1,3}(?:\s*(?:of|\/)\s*\d{1,3})?|\d{1,3}\s*(?:of|\/)\s*\d{1,3}|-\s*\d{1,3}\s*-)$/i;

/* ---------- text → raw questions ---------- */

export function parseText(input: string, sourceName = 'Pasted text'): ParseResult {
  const warnings: string[] = [];
  let text = input.replace(/\r\n?/g, '\n').replace(/ /g, ' ').replace(/[•●▪◦]/g, ' ');
  if (text.length > LIMITS.maxTextChars) {
    text = text.slice(0, LIMITS.maxTextChars);
    warnings.push(`${sourceName} is very long; only the first ${LIMITS.maxTextChars.toLocaleString()} characters were read.`);
  }
  let lines = text
    .split('\n')
    .map((l) => l.replace(/\t/g, ' ').trim())
    .filter((l) => !RE_PAGE_LINE.test(l));

  // Answer key section at the end ("Answer Key", "ANSWER KEY / SUGGESTED ANSWERS", "Answer key: 1. A 2. B").
  let key = new Map<number, string>();
  const keyAt = lines.findIndex((l) => RE_KEY_HEADER.test(l) && !RE_QUESTION.test(l));
  if (keyAt >= 0) {
    const rest = lines[keyAt].replace(RE_KEY_HEADER_START, '').replace(/^[^:]*:\s*/, '');
    const keyLines = [...(/\d/.test(rest) ? [rest] : []), ...lines.slice(keyAt + 1)].filter(Boolean);
    key = parseKeyLines(keyLines);
    lines = lines.slice(0, keyAt);
  }

  const numbered = lines.some((l) => RE_QUESTION.test(l) && !RE_CHOICE.test(l));
  const raws: RawQ[] = [];
  let section: { type: QType | null; points: number | null } = { type: null, points: null };
  let cur: RawQ | null = null;
  let unnumberedCount = 0;

  const start = (num: number | null, rest: string) => {
    if (cur) raws.push(cur);
    const n = num ?? ++unnumberedCount;
    cur = { num, prompt: '', choices: [], marked: null, answer: null, typeHint: section.type, points: section.points, label: `${sourceName}, question ${n}` };
    addToPrompt(rest);
  };
  const addToPrompt = (t: string) => {
    if (!cur || !t) return;
    // Choices written right after the question on the same line.
    const inline = splitInlineChoices(t);
    if (inline && cur.choices.length === 0) {
      const first = t.search(/(?:^|\s)\(?[aA][.)]\s+/);
      if (first > 0) cur.prompt = clean(`${cur.prompt} ${t.slice(0, first)}`);
      inline.forEach(addChoice);
      return;
    }
    cur.prompt = clean(`${cur.prompt} ${t}`);
  };
  const addChoice = (t: string) => {
    if (!cur) return;
    const [txt, marked] = takeMark(t);
    if (marked) cur.marked = cur.marked == null ? cur.choices.length : -1; // -1 = several marked
    cur.choices.push(txt);
  };

  for (const line of lines) {
    if (!line) {
      // Blank lines separate unnumbered questions.
      if (!numbered && cur && (cur.prompt || cur.choices.length)) {
        raws.push(cur);
        cur = null;
      }
      continue;
    }
    const header = !RE_CHOICE.test(line) || /^[ivx]+\./i.test(line) ? isSectionHeader(line) : null;
    if (header && !(RE_QUESTION.test(line) && /\?\s*$/.test(line))) {
      if (cur) raws.push(cur);
      cur = null;
      section = header;
      continue;
    }
    const ans = line.match(RE_ANSWER);
    if (ans && cur) {
      cur.answer = clean(ans[1]);
      continue;
    }
    const pts = line.match(RE_POINTS_LINE);
    if (pts && cur) {
      cur.points = Number(pts[1]);
      continue;
    }
    const choice = line.match(RE_CHOICE);
    // A letter line is a choice only inside a question (and "I. …" headers were handled above).
    if (choice && cur && (choice[2].toLowerCase() === String.fromCharCode(97 + cur.choices.length) || choice[1])) {
      const inline = splitInlineChoices(line);
      if (inline && inline.length > 1) inline.forEach(addChoice);
      else addChoice(`${choice[1]}${choice[3]}`);
      continue;
    }
    const q = !choice || !cur ? line.match(RE_QUESTION) : null;
    if (numbered && q) {
      start(Number(q[1] ?? q[3]), q[2] ?? q[4] ?? '');
      continue;
    }
    if (!numbered && !cur) {
      start(null, line);
      continue;
    }
    if (!cur) {
      // Text before the first question (title, directions) is skipped.
      continue;
    }
    if (cur.choices.length) cur.choices[cur.choices.length - 1] = clean(`${cur.choices[cur.choices.length - 1]} ${line}`);
    else addToPrompt(line);
  }
  if (cur) raws.push(cur);

  for (const r of raws) if (r.answer == null && r.num != null && key.has(r.num)) r.answer = key.get(r.num)!;
  return finish(raws, warnings, sourceName);
}

/* ---------- spreadsheet rows → raw questions ---------- */

const COLS: [keyof ColMap, RegExp][] = [
  ['num', /^(no|#|number|item no|item number|num|q no)$/],
  ['question', /^(questions?|prompt|item|items|tanong|question text|statement)$/],
  ['type', /^(type|question type|kind|format)$/],
  ['answer', /^(answers?|correct|correct answer|key|answer key|ans|sagot|correct option)$/],
  ['points', /^(points?|pts|score|marks?|weight)$/],
  ['choices', /^(choices|options|answer choices|selections)$/],
];
type ColMap = { num?: number; question?: number; type?: number; answer?: number; points?: number; choices?: number };

export function parseRows(rows: string[][], sourceName: string): ParseResult {
  const warnings: string[] = [];
  const cells = rows.map((r) => r.map((c) => clean(String(c ?? ''))));
  let headerAt = -1;
  let map: ColMap = {};
  let choiceCols: number[] = [];
  for (let i = 0; i < Math.min(cells.length, 6) && headerAt < 0; i++) {
    const m: ColMap = {};
    const cc: number[] = [];
    cells[i].forEach((c, ci) => {
      const n = norm(c);
      for (const [k, re] of COLS) if (re.test(n) && m[k] == null) m[k] = ci;
      if (/^(choice|option|opt)?\s*([a-h]|[1-8])$/.test(n) && !/^(no|#)$/.test(n)) cc.push(ci);
    });
    if (m.question != null) {
      headerAt = i;
      map = m;
      choiceCols = cc.filter((ci) => ci !== m.num && ci !== m.points);
    }
  }
  if (headerAt < 0) {
    // No header row: read each row as lines of text (works for sheets laid out like a document).
    const text = cells.map((r) => r.filter(Boolean).join(' ')).join('\n');
    const res = parseText(text, sourceName);
    if (!res.questions.length) {
      res.warnings.push(`${sourceName}: add a header row with at least a “Question” column (and Choice A, Choice B…, Answer, Type, Points).`);
    }
    return res;
  }
  const raws: RawQ[] = [];
  for (let i = headerAt + 1; i < cells.length; i++) {
    const r = cells[i];
    const prompt = r[map.question!] ?? '';
    if (!prompt) continue;
    let choices = choiceCols.map((ci) => r[ci] ?? '').filter(Boolean);
    if (!choices.length && map.choices != null && r[map.choices]) choices = r[map.choices].split(/\s*(?:\||;|\n)\s*/).filter(Boolean);
    let marked: number | null = null;
    choices = choices.map((c, ci) => {
      const [t, m] = takeMark(c);
      if (m) marked = marked == null ? ci : -1;
      return t;
    });
    const pts = map.points != null ? Number(r[map.points]) : NaN;
    raws.push({
      num: map.num != null && /^\d+$/.test(r[map.num] ?? '') ? Number(r[map.num]) : null,
      prompt,
      choices,
      marked,
      answer: map.answer != null ? r[map.answer] || null : null,
      typeHint: map.type != null && r[map.type] ? typeFromWords(r[map.type]) ?? typeFromCode(r[map.type]) : null,
      points: pts >= 1 && pts <= 100 ? Math.round(pts) : null,
      label: `${sourceName}, row ${i + 1}`,
    });
  }
  return finish(raws, warnings, sourceName);
}

function typeFromCode(s: string): QType | null {
  const n = norm(s).replace(/\s/g, '');
  const codes: Record<string, QType> = { mc: 'multiple_choice', mcq: 'multiple_choice', tf: 'true_false', mtf: 'modified_true_false', id: 'identification', sa: 'short_answer', enum: 'enumeration', es: 'essay' };
  return codes[n] ?? null;
}

/* ---------- raw → final question ---------- */

const ESSAY_WORDS = /\b(explain|discuss|describe|elaborate|in your own words|justify|why do you think|essay|reflect|compare and contrast|ipaliwanag|talakayin)\b/i;
const wordCount = (s: string) => norm(s).split(' ').filter(Boolean).length;
/** "JS / JavaScript", "h1; <h1>", "cat or dog" → accepted answers. A sentence is kept whole ("…, or avoid plastics"). */
const alternatives = (s: string) => {
  const parts = s.split(/\s*(?:\/|;|\|)\s*/).map(clean).filter(Boolean);
  return parts.flatMap((p) => (wordCount(p) <= 6 ? p.split(/\s+or\s+/i).map(clean).filter(Boolean) : [p]));
};
/** "Sample answer: …" → "…" */
const stripAnswerLabel = (s: string) => clean(s.replace(/^(?:sample|suggested|possible|expected|model)\s+(?:answers?|responses?)\s*[:.\-–—]\s*/i, ''));

function letterIndex(ans: string, count: number): number | null {
  const m = ans.match(/^\(?([a-hA-H])\)?(?:\s*[.):\-–—]\s*.*)?$/);
  if (!m) return null;
  const i = m[1].toLowerCase().charCodeAt(0) - 97;
  return i < count ? i : null;
}

function resolve(r: RawQ): ParsedQuestion | null {
  const warnings: string[] = [];
  let [prompt, tagType] = takeTypeTag(clean(r.prompt));
  let points = r.points;
  const [p2, inlinePts] = takePoints(prompt);
  if (inlinePts != null && p2) {
    prompt = p2;
    points = inlinePts;
  }
  prompt = clean(prompt.replace(/^[:.\-–—]\s*/, ''));
  if (!prompt) return null;
  let type: QType | null = tagType ?? r.typeHint;
  const choices = r.choices.map(clean).filter(Boolean).slice(0, LIMITS.maxChoices);
  if (r.choices.length > LIMITS.maxChoices) warnings.push(`Only the first ${LIMITS.maxChoices} choices were kept.`);
  const answer = r.answer ? stripAnswerLabel(r.answer) || null : null;

  const isTfChoices = choices.length === 2 && truth(choices[0]) === true && truth(choices[1]) === false;
  if (!type) {
    if (isTfChoices) type = 'true_false';
    else if (choices.length >= 2) type = 'multiple_choice';
    else if (/^(true|false)\b|\btrue\s*(or|\/)\s*false\b/i.test(prompt) || (answer != null && truth(answer) != null && norm(answer).split(' ').length === 1)) type = 'true_false';
    else if (answer && norm(answer).split(' ').length > 8) type = 'short_answer';
    else if (answer) type = 'identification';
    else if (ESSAY_WORDS.test(prompt)) type = 'essay';
    else {
      type = 'identification';
      warnings.push('No answer was found. Add the correct answer or change the question type.');
    }
  }
  const base = { prompt, source: r.label, warnings };

  switch (type) {
    case 'multiple_choice': {
      if (choices.length < 2) {
        // Tagged as multiple choice but no choices: keep it, the instructor adds them.
        warnings.push('Add at least two choices.');
        return { ...base, type, choices: [...choices, '', ''].slice(0, Math.max(2, choices.length)), correct_index: null, answer: {}, points: points ?? 1 };
      }
      let idx = r.marked != null && r.marked >= 0 ? r.marked : null;
      if (idx == null && answer) {
        idx = letterIndex(answer, choices.length);
        if (idx == null) {
          const a = norm(answer.replace(/^\(?[a-hA-H]\)?\s*[.):\-–—]\s*/, ''));
          const found = choices.findIndex((c) => norm(c) === a);
          idx = found >= 0 ? found : null;
        }
      }
      if (idx == null) warnings.push('Choose the correct answer.');
      const dupes = new Set(choices.map(norm)).size !== choices.length;
      if (dupes) warnings.push('Two choices are the same.');
      return { ...base, type, choices, correct_index: idx, answer: {}, points: points ?? 1 };
    }
    case 'true_false':
    case 'modified_true_false': {
      let value = truth(answer);
      if (value == null && isTfChoices && r.marked != null && r.marked >= 0) value = r.marked === 0;
      if (value == null && choices.length >= 2 && answer) {
        const li = letterIndex(answer, choices.length);
        if (li != null) value = truth(choices[li]);
      }
      if (value == null) warnings.push('Mark it True or False.');
      if (type === 'modified_true_false') {
        const correction = answer ? clean(answer.replace(/^\W*(t|true|tama|f|false|mali)\b\W*/i, '')) : '';
        if (value === false && !correction) warnings.push('Give the word that makes the statement true.');
        return { ...base, type, choices: [], correct_index: null, answer: { value: value ?? true, accepted: value === false ? alternatives(correction) : [] }, points: points ?? 1 };
      }
      return { ...base, type, choices: [], correct_index: null, answer: { value: value ?? true }, points: points ?? 1 };
    }
    case 'identification':
    case 'short_answer': {
      // A long expected answer can't be matched word for word: keep it whole for the instructor to check against.
      const long = !!answer && wordCount(answer) > 8;
      const accepted = !answer ? [] : long ? [answer] : alternatives(answer);
      // Short answers vary in wording, so they start as "I'll check it myself" (switchable to automatic).
      const check: Check = type === 'short_answer' || long ? 'manual' : 'exact';
      if (!accepted.length && !warnings.length) warnings.push(type === 'short_answer' ? 'No expected answer was found. You will check it yourself, or add the expected answer.' : 'Add the correct answer.');
      else if (long && type === 'identification') warnings.push('The answer is long, so it is set to be checked by you. Shorten it to check it automatically.');
      return { ...base, type, choices: [], correct_index: null, answer: { accepted, check }, points: points ?? 1 };
    }
    case 'enumeration': {
      const items = answer ? answer.split(/\s*[,;|]\s*|\n/).map((x) => alternatives(x)).filter((x) => x.length) : [];
      if (!items.length) warnings.push('List the expected items.');
      return { ...base, type, choices: [], correct_index: null, answer: { items }, points: items.length || 1 };
    }
    case 'essay':
      return { ...base, type, choices: [], correct_index: null, answer: { guide: answer ?? '' }, points: points ?? 5 };
  }
}

function finish(raws: RawQ[], warnings: string[], sourceName: string): ParseResult {
  const questions: ParsedQuestion[] = [];
  for (const r of raws) {
    const q = resolve(r);
    if (q) questions.push(q);
  }
  if (!questions.length) warnings.push(`No questions were found in ${sourceName}. Number each question (1., 2., …) and put choices on their own lines (A., B., …).`);
  if (questions.length > LIMITS.maxQuestions) {
    warnings.push(`Only the first ${LIMITS.maxQuestions} questions were kept.`);
    questions.length = LIMITS.maxQuestions;
  }
  return { questions, warnings };
}

/* ---------- merging ---------- */

/** Same question twice (same words, ignoring case, spaces and punctuation). */
export const questionKey = (q: { prompt: string }) => norm(q.prompt);

/** Keeps the first copy of each question; `existing` prompts (already in the quiz) are skipped too. */
export function dedupe(questions: ParsedQuestion[], existing: string[] = []): { questions: ParsedQuestion[]; duplicates: string[] } {
  const seen = new Set(existing.map((p) => norm(p)).filter(Boolean));
  const out: ParsedQuestion[] = [];
  const duplicates: string[] = [];
  for (const q of questions) {
    const k = questionKey(q);
    if (seen.has(k)) {
      duplicates.push(q.prompt.length > 70 ? `${q.prompt.slice(0, 67)}…` : q.prompt);
      continue;
    }
    seen.add(k);
    out.push(q);
  }
  return { questions: out, duplicates };
}
