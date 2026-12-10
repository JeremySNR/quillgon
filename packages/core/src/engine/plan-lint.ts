/**
 * Two ways a plan fails that a reader feels as boredom, caught in the plan's own words before
 * any prose is written:
 *  - deferral: the planner hands a choice back to the author ("author-selected mechanism",
 *    "without inventing the wording") instead of deciding it, so the scene happens off-page;
 *  - stall: a scene ends where it began ("remains inconclusive", "neither X nor Y"), and two
 *    in a row are a middle that does not move.
 * Code, not a model: it is free, it runs on every chapter, and the words are unmistakable.
 */

const DEFER = new RegExp(
  [
    String.raw`\bauthor[- ](?:selected|chosen|decided|supplied)\b`,
    String.raw`\bauthor['’]s (?:[a-z]+ ){0,2}(?:decision|choice|selection)\b`,
    String.raw`\b(?:for|to|by) the author\b`,
    String.raw`\brequires? (?:the )?author\b`,
    String.raw`\bwithout inventing\b`,
    String.raw`\breserv(?:e|es|ed|ing)\b[^.]{0,60}\bfor (?:the )?(?:author|later)\b`,
    String.raw`\b(?:left|leaves|leave) (?:open|undecided|unspecified)\b`,
  ].join('|'),
  'i',
);

const STALL = new RegExp(
  [
    String.raw`\b(?:remains?|still|stays?) (?:unresolved|inconclusive|unclear|unanswered|unestablished|undecided|pending)\b`,
    String.raw`\binconclusive\b`,
    String.raw`\bno [a-z' -]{1,40}? (?:is|are|was|were|has been|have been) (?:yet )?(?:established|obtained|found|supplied|settled|confirmed)\b`,
    String.raw`\bneither\b[^.]{1,100}\bnor\b`,
  ].join('|'),
  'i',
);

export interface PlanProblem {
  kind: 'deferred' | 'stalled';
  where: string;
  evidence: string;
}

interface CardLike {
  id: string;
  title?: string;
  purpose?: string;
  outcome?: string;
  beats?: string[];
}

const quote = (text: string, m: RegExpMatchArray) => {
  const at = m.index ?? 0;
  const start = Math.max(0, text.lastIndexOf('.', at) + 1);
  const end = text.indexOf('.', at + m[0].length);
  return text.slice(start, end < 0 ? undefined : end + 1).trim().slice(0, 220);
};

/** Text that hands a decision back to the author. */
export function deferral(text: string): string | null {
  const m = text.match(DEFER);
  return m ? quote(text, m) : null;
}

/** An outcome where nothing changed. */
export function stall(text: string): string | null {
  const m = text.match(STALL);
  return m ? quote(text, m) : null;
}

/** Problems in one chapter's cards, in order. A single static scene is allowed; two in a row are a stall. */
export function cardProblems(cards: CardLike[]): PlanProblem[] {
  const out: PlanProblem[] = [];
  for (const c of cards) {
    for (const text of [c.purpose ?? '', c.outcome ?? '', ...(c.beats ?? [])]) {
      const hit = deferral(text);
      if (hit) {
        out.push({ kind: 'deferred', where: c.id, evidence: hit });
        break;
      }
    }
  }
  const still = cards.map((c) => stall(c.outcome ?? ''));
  for (let i = 1; i < cards.length; i++) {
    if (still[i] && still[i - 1]) out.push({ kind: 'stalled', where: `${cards[i - 1].id}–${cards[i].id}`, evidence: `${cards[i - 1].id}: “${still[i - 1]}” then ${cards[i].id}: “${still[i]}”` });
  }
  return out;
}

/** The same problems, as instructions for the planner's second attempt. */
export function revisionNotes(problems: PlanProblem[]): string[] {
  return problems.map((p) =>
    p.kind === 'deferred'
      ? `${p.where} leaves a choice to the author ("${p.evidence}"). Decide it yourself and put the concrete answer in the beats.`
      : `${p.where} is a stall (${p.evidence}). Make something change in each scene: a gain, a loss, a discovery, an injury, a new place or problem.`,
  );
}
