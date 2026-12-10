import { cosine } from './embed.js';
import { countWords, narrationMask, paragraphs, sentences } from './text.js';
import { sampleProse } from './style-sheet.js';
import type { Project } from './project.js';
import { sceneOrder } from './project.js';

/**
 * Habits of machine prose that a word list cannot catch, as rates. Each is counted by code
 * and judged against a range measured on human writing (the author's own pages and anything
 * in style/reference/), never against a fixed target: a rate pushed to zero is as artificial
 * as one that is too high.
 */
export interface ProseRates {
  words: number;
  /** Per 1,000 words. */
  em_dashes: number;
  /** "X, Y and Z" lists of three. */
  triads: number;
  /** Deny-then-assert: "not X but Y", "rather than", "It wasn't X. It was Y." */
  antithesis: number;
  /** Sentences that end on a tacked-on "-ing" phrase. */
  trailing_participles: number;
  /** "like a…", "as if", "as though", "as X as". */
  similes: number;
  /** Stock physical reactions: hearts pounding, breath catching, jaws tightening. */
  body_beats: number;
  smell: number;
  /** Spread of sentence lengths: standard deviation over mean. Low is monotonous. */
  sentence_cv: number;
  /** Spread of paragraph lengths, the same way. */
  paragraph_cv: number;
}

export type RateKey = Exclude<keyof ProseRates, 'words'>;

/** "I like the…", "would like a…": the verb, not a comparison. */
const LIKE_AS_VERB = /\b(?:i|you|we|they|he|she|would|wouldn['’]t|did|didn['’]t|do|don['’]t|does|doesn['’]t|to|really|not|never|always)\s+$/i;

const RE = {
  triad: /\b[\w'’-]+(?: [\w'’-]+){0,2}, [\w'’-]+(?: [\w'’-]+){0,2},? and [\w'’-]+/g,
  antithesis: [
    /\bnot (?:just|only|merely|simply)\b[^.!?]{1,80}?\bbut\b/gi,
    /\bnot [^.!?,;]{1,40}[,;—–] but\b/gi,
    /\brather than\b/gi,
    /\b(?:wasn['’]t|isn['’]t|weren['’]t|aren['’]t|was not|is not|were not)\b[^.!?]{1,60}[.!?]\s+(?:It|This|That|She|He|They|There) (?:was|is|were|are)\b/g,
    /\b\w+n['’]t [^.!?,;]{1,40}[,;—–] (?:it|she|he|they|this|that) (?:was|were|is|are)\b/gi,
  ],
  trailing: /,\s+[a-z]{2,}ing\s[^,.!?;]{3,80}[.!?]["'’”]?(?=\s|$)/g,
  simile: /\b(?:like (?:a|an|the|some|something|someone|so many)\b|as if\b|as though\b|as [a-z]+ as\b)/gi,
  body: [
    /\b(?:heart|pulse|breath|stomach|chest|throat|jaw|fists?|shoulders?|spine|skin|knuckles|gut|hands?|fingers?)\s+(?:[\w'’]+\s+){0,3}?(?:pounded|pounding|hammered|hammering|raced|racing|caught|hitched|tightened|tightening|clenched|clenching|dropped|lurched|twisted|churned|constricted|prickled|crawled|stiffened|tensed|whitened|fluttered|skipped|quickened|trembled|trembling|shook|shaking)\b/gi,
    /\b(?:let out|released|exhaled) a (?:long |slow |shaky |deep )?breath\b/gi,
    /\bbreath (?:he|she|they|i) (?:hadn['’]t|didn['’]t|had not|did not)\b/gi,
    /\bswallowed hard\b/gi,
    /\b(?:a|the) (?:shiver|chill) (?:ran|went|crept|slid) (?:down|up|through)\b/gi,
  ],
  smell: /\b(?:smell(?:ed|s|ing)?|smelt|scent(?:ed|s)?|odou?rs?|stench|reek(?:ed|ing|s)?|aromas?|whiff)\b/gi,
};

const count = (text: string, re: RegExp) => (text.match(re) ?? []).length;
const round = (n: number, d = 2) => Math.round(n * 10 ** d) / 10 ** d;
const cv = (xs: number[]) => {
  if (xs.length < 2) return 0;
  const mean = xs.reduce((a, b) => a + b, 0) / xs.length;
  if (!mean) return 0;
  return Math.sqrt(xs.reduce((a, b) => a + (b - mean) ** 2, 0) / xs.length) / mean;
};

/** Similes in a text: comparisons with like, as if, as though and as…as. */
export function similes(text: string): number {
  let n = 0;
  for (const m of text.matchAll(RE.simile)) {
    if (/^like/i.test(m[0]) && LIKE_AS_VERB.test(text.slice(Math.max(0, m.index! - 24), m.index!))) continue;
    n++;
  }
  return n;
}

export function proseRates(text: string): ProseRates {
  const words = countWords(text);
  const per1k = (n: number) => (words ? round((n / words) * 1000) : 0);
  const narration = narrationMask(text);
  const sents = sentences(text).map((s) => s.words).filter((w) => w > 0);
  const paras = paragraphs(text).map((p) => countWords(p.text)).filter((w) => w > 0);
  return {
    words,
    em_dashes: per1k(count(text, /—/g)),
    triads: per1k(count(narration, RE.triad)),
    antithesis: per1k(RE.antithesis.reduce((n, re) => n + count(text, re), 0)),
    trailing_participles: per1k(count(narration, RE.trailing)),
    similes: per1k(similes(text)),
    body_beats: per1k(RE.body.reduce((n, re) => n + count(text, re), 0)),
    smell: per1k(count(text, RE.smell)),
    sentence_cv: round(cv(sents)),
    paragraph_cv: round(cv(paras)),
  };
}

export interface RateRange {
  min?: number;
  max?: number;
}
export type RateRanges = Record<RateKey, RateRange>;

/**
 * Used only when there is too little human text to measure. These are guards against the
 * known direction of failure, set loosely; they are a judgement, not measured baselines
 * (none are published for fiction). A reference corpus replaces them.
 */
export const DEFAULT_RANGES: RateRanges = {
  em_dashes: { max: 4 },
  triads: { max: 2.5 },
  antithesis: { max: 1.2 },
  trailing_participles: { max: 6 },
  similes: { max: 5 },
  body_beats: { max: 3 },
  smell: { max: 2 },
  sentence_cv: { min: 0.5 },
  paragraph_cv: { min: 0.45 },
};

/** Words of human text needed before its rates are trusted over the defaults. */
export const REFERENCE_MIN_WORDS = 1500;

/** Ranges from human text: up to half as much again for the counted habits, three quarters of the spread for rhythm. */
export function rangesFrom(reference: string): { ranges: RateRanges; measured: boolean; words: number; rates: ProseRates } {
  const rates = proseRates(reference);
  if (rates.words < REFERENCE_MIN_WORDS) return { ranges: DEFAULT_RANGES, measured: false, words: rates.words, rates };
  // A floor per habit, so one that happens to be absent from the reference is not banned outright.
  const floor: Record<string, number> = { em_dashes: 1, triads: 1, antithesis: 0.5, trailing_participles: 2, similes: 1.5, body_beats: 1, smell: 0.8 };
  const ranges = {} as RateRanges;
  for (const k of Object.keys(DEFAULT_RANGES) as RateKey[]) {
    if (k === 'sentence_cv' || k === 'paragraph_cv') ranges[k] = { min: round(rates[k] * 0.75) };
    else ranges[k] = { max: round(Math.max(rates[k] * 1.5, floor[k])) };
  }
  return { ranges, measured: true, words: rates.words, rates };
}

/** The human text a book is measured against: the author's samples plus style/reference/. */
export function referenceText(p: Project): string {
  return [sampleProse(p.style.samples), ...(p.style.reference ?? [])].filter(Boolean).join('\n\n');
}

export const RATE_LABEL: Record<RateKey, string> = {
  em_dashes: 'Em dashes',
  triads: 'Lists of three',
  antithesis: 'Deny-then-assert turns ("not X but Y", "rather than")',
  trailing_participles: 'Sentences ending on an "-ing" phrase',
  similes: 'Similes',
  body_beats: 'Stock physical reactions (hearts, breath, jaws)',
  smell: 'Smells',
  sentence_cv: 'Variety of sentence length',
  paragraph_cv: 'Variety of paragraph length',
};

export interface RateFinding {
  key: RateKey;
  value: number;
  range: RateRange;
  message: string;
}

/** Scenes shorter than this are too small for rates to mean anything. */
export const RATES_MIN_WORDS = 300;

export function rateFindings(text: string, ranges: RateRanges, measured = false): RateFinding[] {
  const r = proseRates(text);
  if (r.words < RATES_MIN_WORDS) return [];
  const against = measured ? "the author's pages" : 'the usual range';
  const out: RateFinding[] = [];
  for (const key of Object.keys(ranges) as RateKey[]) {
    const range = ranges[key];
    const value = r[key];
    const spread = key === 'sentence_cv' || key === 'paragraph_cv';
    if (range.max !== undefined && value > range.max) out.push({ key, value, range, message: `${RATE_LABEL[key]}: ${value} per 1,000 words; ${against} stay under ${range.max}.` });
    if (range.min !== undefined && value < range.min) out.push({ key, value, range, message: `${RATE_LABEL[key]} is low (${value}; ${against} are at ${range.min} or more)${spread ? ': lengths are too even' : ''}.` });
  }
  return out;
}

// ------------------------------------------------------------------ per-model lexicon

const STOPWORDS = new Set(
  'a an and are as at be been but by for from had has have he her hers him his i if in into is it its me my no not of on or our she so than that the their them then there they this to too up us was we were what when where which who will with would you your said says say just like out over back down off now one all any some about could did do does get got go going know more only own same should through very can after before again once here how why still even'.split(' '),
);

function grams(text: string, n: number): string[] {
  const toks = (text.toLowerCase().match(/[a-z][a-z'’]*/g) ?? []).map((w) => w.replace(/’/g, "'"));
  const out: string[] = [];
  for (let i = 0; i + n <= toks.length; i++) {
    const g = toks.slice(i, i + n);
    if (g.every((w) => STOPWORDS.has(w))) continue;
    if (n === 1 && g[0].length < 4) continue;
    out.push(g.join(' '));
  }
  return out;
}

export interface LexiconEntry {
  phrase: string;
  /** Uses in the generated prose. */
  count: number;
  /** Scenes it appears in. */
  scenes: number;
  per_1k: number;
  reference_per_1k: number;
  /** How many times more often than in the human reference (smoothed). */
  ratio: number;
}

/** Words of reference text below which an over-use ratio is mostly noise. */
export const LEXICON_MIN_REFERENCE_WORDS = 5000;

/**
 * The words and phrases this book's generated prose leans on, measured against human text:
 * which is how the over-used vocabulary of a particular model is found, since it changes
 * with every model and a fixed list goes stale. Names and one-scene phrases are left out.
 */
export function slopLexicon(scenes: string[], reference: string, opts: { names?: string[]; limit?: number; minCount?: number; minScenes?: number } = {}): LexiconEntry[] {
  const names = new Set((opts.names ?? []).flatMap((n) => n.toLowerCase().split(/\s+/)));
  const genWords = scenes.reduce((n, s) => n + countWords(s), 0) || 1;
  const refWords = countWords(reference) || 1;
  const out: LexiconEntry[] = [];
  for (const n of [1, 2, 3]) {
    const gen = new Map<string, { count: number; scenes: Set<number> }>();
    scenes.forEach((s, i) => {
      for (const g of grams(s, n)) {
        const e = gen.get(g) ?? { count: 0, scenes: new Set<number>() };
        e.count++;
        e.scenes.add(i);
        gen.set(g, e);
      }
    });
    const ref = new Map<string, number>();
    for (const g of grams(reference, n)) ref.set(g, (ref.get(g) ?? 0) + 1);
    for (const [phrase, e] of gen) {
      if (e.count < (opts.minCount ?? (n === 1 ? 6 : 4)) || e.scenes.size < Math.min(scenes.length, opts.minScenes ?? 2)) continue;
      if (phrase.split(' ').some((w) => names.has(w))) continue;
      const per = (e.count / genWords) * 1000;
      const refPer = ((ref.get(phrase) ?? 0) / refWords) * 1000;
      // Add-half smoothing on the reference, so a phrase absent from it gets a large but finite ratio.
      const ratio = per / (((ref.get(phrase) ?? 0) + 0.5) / refWords / 0.001);
      if (ratio < 4) continue;
      out.push({ phrase, count: e.count, scenes: e.scenes.size, per_1k: round(per), reference_per_1k: round(refPer), ratio: round(ratio, 1) });
    }
  }
  // A trigram and the bigram inside it are one habit: keep the longer when it accounts for most uses.
  const kept = out.filter((e) => !out.some((o) => o !== e && o.phrase.includes(e.phrase) && o.phrase.length > e.phrase.length && o.count >= e.count * 0.7));
  return kept.sort((a, b) => b.ratio * Math.log2(1 + b.count) - a.ratio * Math.log2(1 + a.count)).slice(0, opts.limit ?? 40);
}

/** Every written scene's prose, in story order. */
export function writtenScenes(p: Project): string[] {
  return sceneOrder(p)
    .map((s) => p.scenes.get(s)!.prose?.body ?? '')
    .filter(Boolean);
}

/** How alike two scenes' rate profiles are; used to spot a book whose scenes all move the same way. */
export function rateVector(r: ProseRates): number[] {
  return [r.em_dashes, r.triads, r.antithesis, r.trailing_participles, r.similes, r.body_beats, r.smell, r.sentence_cv * 10, r.paragraph_cv * 10];
}
export const rateSimilarity = (a: ProseRates, b: ProseRates) => cosine(rateVector(a), rateVector(b));
