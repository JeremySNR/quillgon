import { createHash } from 'node:crypto';

/**
 * Checking the judge against a person. A model judge leans towards polished, decorated,
 * explanatory prose: the direction experts mark as machine-written. Before its verdicts
 * steer anything (the line-edit gate, draft selection, `eval compare`), a set of blind
 * pairs is labelled by a skilled reader and the judge is scored against those labels.
 */

export type Side = 'first' | 'second';
export type Label = Side | 'tie';

export interface CalibrationPair {
  id: string;
  /**
   * `pair`: the same scene from two runs, sides shuffled.
   * `human`: a passage of acclaimed human writing against generated prose (the human side should win).
   * `decoy`: a deliberately overwritten passage against generated prose (the decoy should lose).
   */
  kind: 'pair' | 'human' | 'decoy';
  premise: string;
  role: string;
  first: string;
  second: string;
  /** Hidden from the reader. For `pair`: which run each side came from. For controls: the side that should win. */
  key: { first: string; second: string; expected?: Side };
}

export interface SceneSample {
  premise: string;
  role: string;
  prose: string;
}

const words = (s: string) => s.trim().split(/\s+/).filter(Boolean).length;

/**
 * The opening of a scene, 300 to 500 words, ending on a paragraph where it can. Pairs are
 * read at this length because that is where expert preferences have been measured, and
 * because nobody labels a hundred whole scenes.
 */
export function excerpt(text: string, min = 300, max = 500): string {
  const paras = text.trim().split(/\n\s*\n/);
  const out: string[] = [];
  let n = 0;
  for (const p of paras) {
    const w = words(p);
    if (n >= min) break;
    if (n + w > max) {
      if (!out.length || n < min * 0.6) {
        // One long paragraph: cut it at a sentence.
        const sentences = p.match(/[^.!?]+[.!?]+["'’”]?\s*/g) ?? [p];
        let part = '';
        for (const s of sentences) {
          if (n + words(part + s) > max) break;
          part += s;
        }
        if (part.trim()) out.push(part.trim());
      }
      break;
    }
    out.push(p);
    n += w;
  }
  return out.join('\n\n');
}

/** A coin that always lands the same way for the same pair, so an export can be reproduced. */
function flip(id: string, seed: string): boolean {
  return (createHash('sha256').update(`${seed}:${id}`).digest()[0] & 1) === 1;
}

/** Blind pairs from two runs: the same premise and scene role, excerpted alike, sides shuffled. */
export function buildPairs(a: SceneSample[], b: SceneSample[], opts: { seed?: string; human?: string[]; decoy?: string[] } = {}): CalibrationPair[] {
  const seed = opts.seed ?? 'quillgon';
  const pairs: CalibrationPair[] = [];
  const pad = (n: number) => String(n).padStart(3, '0');
  for (const sb of b) {
    const sa = a.find((x) => x.premise === sb.premise && x.role === sb.role);
    if (!sa?.prose || !sb.prose) continue;
    const id = `p${pad(pairs.length + 1)}`;
    const [ea, eb] = [excerpt(sa.prose), excerpt(sb.prose)];
    if (words(ea) < 120 || words(eb) < 120) continue;
    const bFirst = flip(id, seed);
    pairs.push({ id, kind: 'pair', premise: sb.premise, role: sb.role, first: bFirst ? eb : ea, second: bFirst ? ea : eb, key: { first: bFirst ? 'b' : 'a', second: bFirst ? 'a' : 'b' } });
  }
  // Controls are judged by the model only: their right answer is known.
  const generated = b.filter((s) => s.prose).map((s) => excerpt(s.prose));
  const control = (kind: 'human' | 'decoy', texts: string[]) =>
    texts.forEach((t, i) => {
      if (!generated.length) return;
      const id = `${kind[0]}${pad(i + 1)}`;
      const other = generated[i % generated.length];
      const controlFirst = flip(id, seed);
      const controlSide: Side = controlFirst ? 'first' : 'second';
      const expected: Side = kind === 'human' ? controlSide : controlFirst ? 'second' : 'first';
      pairs.push({ id, kind, premise: '', role: kind, first: controlFirst ? excerpt(t) : other, second: controlFirst ? other : excerpt(t), key: { first: controlFirst ? kind : 'generated', second: controlFirst ? 'generated' : kind, expected } });
    });
  control('human', opts.human ?? []);
  control('decoy', opts.decoy ?? []);
  return pairs;
}

/** The pairs as a document to read and judge, with nothing that says where either side came from. */
export function pairsMarkdown(pairs: CalibrationPair[]): string {
  const own = pairs.filter((p) => p.kind === 'pair');
  return [
    '# Which would you keep?',
    '',
    `${own.length} pairs. Each is the opening of the same scene, written twice. Read both, then put \`first\`, \`second\` or \`tie\` against its number in labels.yaml. Go on instinct, as an editor would: which one would you keep in the book? Do not try to guess which is newer.`,
    '',
    ...own.flatMap((p) => [`## ${p.id}`, '', '### First', '', p.first, '', '### Second', '', p.second, '', '---', '']),
  ].join('\n');
}

export function labelsTemplate(pairs: CalibrationPair[]): string {
  return ['# first, second or tie for each pair in pairs.md', ...pairs.filter((p) => p.kind === 'pair').map((p) => `${p.id}: `)].join('\n') + '\n';
}

export interface CalibrationResult {
  pairs: number;
  labelled: number;
  /** Pairs where you and the judge both chose a side. */
  decisive: number;
  agree: number;
  /** Share of decisive pairs where the judge chose what you chose. Null with nothing to compare. */
  agreement: number | null;
  /** 95% interval on that agreement (Wilson). */
  interval: [number, number] | null;
  /** The judge called a tie where you chose, and the other way round. */
  judge_ties: number;
  your_ties: number;
  /** Your preference between the runs: share of your decisive labels that went to run B. */
  b_preferred_by_you: number | null;
  b_preferred_by_judge: number | null;
  /** Controls: acclaimed human passages the judge preferred to generated prose, and overwritten decoys it rejected. */
  human_controls: { passed: number; of: number };
  decoy_controls: { passed: number; of: number };
  verdict: 'trustworthy' | 'usable' | 'unreliable' | 'too-few';
  note: string;
  disagreements: { id: string; you: Label; judge: Label; premise: string; role: string }[];
}

const wilson = (k: number, n: number): [number, number] => {
  const z = 1.96;
  const p = k / n;
  const d = 1 + (z * z) / n;
  const c = p + (z * z) / (2 * n);
  const m = z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n));
  const r = (x: number) => Math.round(x * 100) / 100;
  return [r(Math.max(0, (c - m) / d)), r(Math.min(1, (c + m) / d))];
};

/**
 * Score the judge's verdicts against the reader's labels. Agreement is counted on pairs
 * where both chose a side: a judge that sits on the fence is cautious, not wrong.
 */
export function scoreCalibration(pairs: CalibrationPair[], labels: Record<string, Label | undefined>, verdicts: Record<string, Label | undefined>): CalibrationResult {
  const own = pairs.filter((p) => p.kind === 'pair');
  const round = (x: number) => Math.round(x * 100) / 100;
  let labelled = 0;
  let decisive = 0;
  let agree = 0;
  let judgeTies = 0;
  let yourTies = 0;
  let youB = 0;
  let youDecisive = 0;
  let judgeB = 0;
  let judgeDecisive = 0;
  const disagreements: CalibrationResult['disagreements'] = [];
  for (const p of own) {
    const you = labels[p.id];
    const judge = verdicts[p.id];
    if (judge && judge !== 'tie') {
      judgeDecisive++;
      if (p.key[judge] === 'b') judgeB++;
    }
    if (!you) continue;
    labelled++;
    if (you !== 'tie') {
      youDecisive++;
      if (p.key[you] === 'b') youB++;
    }
    if (!judge) continue;
    if (you === 'tie') {
      if (judge !== 'tie') yourTies++;
      continue;
    }
    if (judge === 'tie') {
      judgeTies++;
      continue;
    }
    decisive++;
    if (you === judge) agree++;
    else disagreements.push({ id: p.id, you, judge, premise: p.premise, role: p.role });
  }
  const controls = (kind: 'human' | 'decoy') => {
    const set = pairs.filter((p) => p.kind === kind && verdicts[p.id]);
    return { passed: set.filter((p) => verdicts[p.id] === p.key.expected).length, of: set.length };
  };
  const human = controls('human');
  const decoy = controls('decoy');
  const agreement = decisive ? round(agree / decisive) : null;
  const interval = decisive ? wilson(agree, decisive) : null;
  const controlsFail = (human.of > 0 && human.passed / human.of < 0.7) || (decoy.of > 0 && decoy.passed / decoy.of < 0.7);
  let verdict: CalibrationResult['verdict'];
  let note: string;
  if (decisive < 20) {
    verdict = 'too-few';
    note = `Only ${decisive} pairs where you and the judge both chose a side. Label at least 50 before reading anything into this; about 66 decisive pairs are needed to tell a 70/30 judge from a coin.`;
  } else if (interval![0] >= 0.6 && !controlsFail) {
    verdict = 'trustworthy';
    note = 'The judge agrees with you well above chance. Its verdicts can gate edits and choose between drafts.';
  } else if (agreement! >= 0.6 && !controlsFail) {
    verdict = 'usable';
    note = 'The judge leans your way, but the interval still reaches chance. Use it to gate edits; label more pairs before turning on multiple drafts.';
  } else {
    verdict = 'unreliable';
    note = controlsFail
      ? 'The judge failed its controls: it preferred generated or overwritten prose to the human passages. Do not let it choose between drafts; revise the judge prompt and score again.'
      : 'The judge is close to a coin against your taste. Do not let it choose between drafts; revise the judge prompt and score again.';
  }
  return {
    pairs: own.length,
    labelled,
    decisive,
    agree,
    agreement,
    interval,
    judge_ties: judgeTies,
    your_ties: yourTies,
    b_preferred_by_you: youDecisive ? round(youB / youDecisive) : null,
    b_preferred_by_judge: judgeDecisive ? round(judgeB / judgeDecisive) : null,
    human_controls: human,
    decoy_controls: decoy,
    verdict,
    note,
    disagreements,
  };
}

/** Read labels.yaml leniently: "first", "1", "a", "left" all mean the first text. */
export function parseLabel(v: unknown): Label | undefined {
  const s = String(v ?? '').trim().toLowerCase();
  if (!s) return undefined;
  if (['first', '1', 'a', 'left', 'one'].includes(s)) return 'first';
  if (['second', '2', 'b', 'right', 'two'].includes(s)) return 'second';
  if (['tie', 'same', 'equal', '=', 'neither', 'both'].includes(s)) return 'tie';
  throw new Error(`labels.yaml: "${s}" is not first, second or tie`);
}
