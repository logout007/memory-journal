import { localDate, type Field } from './template.ts';

/** What a recall question asks for, beyond its words. */
export interface ParsedQuery {
  /** The question with date phrases removed, for embedding and keyword matching. */
  text: string;
  /** Template fields the question is about, e.g. "eat" → food. Empty = any field. */
  fields: Field[];
  /** Inclusive local date range, YYYY-MM-DD. */
  from?: string;
  to?: string;
  /** "When did I last…": prefer the most recent match over the best match. */
  latest: boolean;
  /**
   * Content words to match ("biryani"), without stop words or the cue words
   * that only pick a field ("eat", "meet"). Empty means the filters alone
   * decide ("who did I meet last weekend").
   */
  keywords: string[];
}

const STOP = new Set(
  ('a an and are at be but by did do does done for from had has have how i in is it its me my of on or so that the this to was we were ' +
    'what when where which who whom why will with you your ever time times many much any anything something everything happen happened ' +
    'happening day days thing things tell show list find get got last first most recent latest recently am im ive id there their about')
    .split(' '),
);

/** Keyword terms of a text: lowercase words, no stop words. */
export function terms(text: string): string[] {
  return [...new Set(text.toLowerCase().normalize('NFKC').split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 1 && !STOP.has(w)))];
}

const FIELD_WORDS: [RegExp, Field][] = [
  [/\b(eat|eats|ate|eaten|eating|food|dinner|lunch|breakfast|snack|meal|meals|cook|cooked|drink|drank)\b/, 'food'],
  [/\b(meet|met|meeting|saw|see|seen|talk|talked|spoke|call|called|who|friend|friends|family)\b/, 'people'],
  [/\b(go|went|gone|visit|visited|travel|travelled|traveled|trip|where|place|places)\b/, 'places'],
  [/\b(work|worked|office|job|ship|shipped|project|boss|meeting at work)\b/, 'work'],
  [/\b(feel|felt|feeling|mood|happy|sad|angry|tired|stressed|anxious)\b/, 'mood'],
  [/\b(remember|remind|reminder|todo|to do|renew|deadline)\b/, 'remember'],
];

const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const MONTH_RE = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
const monthIndex = (s: string) => MONTHS.findIndex((m) => m.startsWith(s.slice(0, 3)));

const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const startOfWeek = (d: Date) => addDays(d, -((d.getDay() + 6) % 7)); // Monday
const monthRange = (y: number, m: number) => [localDate(new Date(y, m, 1)), localDate(new Date(y, m + 1, 0))] as const;

type Range = readonly [string, string];

/** Date phrases, most specific first. Each returns a range given today. */
const DATE_RULES: [RegExp, (m: RegExpExecArray, today: Date) => Range][] = [
  [/\b(\d{4})-(\d{2})-(\d{2})\b/, (m) => [m[0], m[0]]],
  [/\bday before yesterday\b/, (_, t) => same(addDays(t, -2))],
  [/\byesterday\b/, (_, t) => same(addDays(t, -1))],
  [/\btoday|tonight|this morning\b/, (_, t) => same(t)],
  [/\b(\d+) days? ago\b/, (m, t) => same(addDays(t, -Number(m[1])))],
  [/\b(?:in the )?(?:last|past) (\d+) (day|week|month)s?\b/, (m, t) => {
    const n = Number(m[1]);
    const from = m[2] === 'day' ? addDays(t, -n) : m[2] === 'week' ? addDays(t, -7 * n) : new Date(t.getFullYear(), t.getMonth() - n, t.getDate());
    return [localDate(from), localDate(t)];
  }],
  [/\b(?:last|past) weekend\b/, (_, t) => {
    const sat = addDays(startOfWeek(t), -2);
    return [localDate(sat), localDate(addDays(sat, 1))];
  }],
  [/\bthis weekend\b/, (_, t) => {
    const sat = addDays(startOfWeek(t), 5);
    return [localDate(sat), localDate(addDays(sat, 1))];
  }],
  [/\blast week\b/, (_, t) => {
    const mon = addDays(startOfWeek(t), -7);
    return [localDate(mon), localDate(addDays(mon, 6))];
  }],
  [/\bthis week\b/, (_, t) => [localDate(startOfWeek(t)), localDate(t)]],
  [/\blast month\b/, (_, t) => monthRange(t.getFullYear(), t.getMonth() - 1)],
  [/\bthis month\b/, (_, t) => [monthRange(t.getFullYear(), t.getMonth())[0], localDate(t)]],
  [/\blast year\b/, (_, t) => [`${t.getFullYear() - 1}-01-01`, `${t.getFullYear() - 1}-12-31`]],
  [/\bthis year\b/, (_, t) => [`${t.getFullYear()}-01-01`, localDate(t)]],
  [new RegExp(`\\b(?:on )?(\\d{1,2})(?:st|nd|rd|th)? (?:of )?${MONTH_RE}(?: (\\d{4}))?\\b`), (m, t) => same(dayOf(t, Number(m[1]), m[2]!, m[3]))],
  [new RegExp(`\\b(?:on )?${MONTH_RE} (\\d{1,2})(?:st|nd|rd|th)?(?:,? (\\d{4}))?\\b`), (m, t) => same(dayOf(t, Number(m[2]), m[1]!, m[3]))],
  [new RegExp(`\\b(?:in|during) ${MONTH_RE}(?: (\\d{4}))?\\b`), (m, t) => {
    const mi = monthIndex(m[1]!);
    const y = m[2] ? Number(m[2]) : mi > t.getMonth() ? t.getFullYear() - 1 : t.getFullYear();
    return monthRange(y, mi);
  }],
  [new RegExp(`\\b(?:on |last )?(${WEEKDAYS.join('|')})\\b`), (m, t) => {
    const want = WEEKDAYS.indexOf(m[1]!);
    let back = (t.getDay() - want + 7) % 7;
    if (back === 0) back = 7; // "on monday" said on a monday means last week's
    return same(addDays(t, -back));
  }],
];

function same(d: Date): Range {
  const s = localDate(d);
  return [s, s];
}

/** "4 dec" with no year means the most recent 4 Dec that is not in the future. */
function dayOf(today: Date, day: number, month: string, year?: string): Date {
  const mi = monthIndex(month);
  if (year) return new Date(Number(year), mi, day);
  const d = new Date(today.getFullYear(), mi, day);
  return d > today ? new Date(today.getFullYear() - 1, mi, day) : d;
}

const LATEST = /\b(last time|when did i last|when was the last|most recent|latest|recently)\b|\blast (?!week|weekend|month|year|\d|monday|tuesday|wednesday|thursday|friday|saturday|sunday)/;

export function parseQuery(question: string, today: Date = new Date()): ParsedQuery {
  let q = ` ${question.toLowerCase().replace(/[’']/g, "'").replace(/[?!.,]+/g, ' ').replace(/\s+/g, ' ').trim()} `;
  const latest = LATEST.test(q);
  let from: string | undefined;
  let to: string | undefined;
  for (const [re, fn] of DATE_RULES) {
    const m = re.exec(q);
    if (m) {
      [from, to] = fn(m, today);
      q = q.replace(m[0], ' ');
      break;
    }
  }
  const fields = FIELD_WORDS.filter(([re]) => re.test(q)).map(([, f]) => f);
  const text = q.replace(/\s+/g, ' ').trim();
  // Cue words pick a field; they are not content. "what did I eat" has no keywords, "eat biryani" has one.
  const keywords = terms(FIELD_WORDS.reduce((s, [re]) => s.replace(new RegExp(re.source, 'g'), ' '), text));
  return { text, fields: [...new Set(fields)], from, to, latest, keywords };
}
