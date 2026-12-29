import { z } from 'zod';
import { cueName, isSlugLine } from '../screenplay.js';
import { FilmPace, FilmQuestionKind, Id } from '../schemas/index.js';

/** Film-specific model contracts. The graph assigns scene IDs and budgets, never the model. */
const field = z.string().trim().min(1);
const returnBeat = z.object({
  id: Id, setup: field, payoff: field,
  plant_in: z.number().int().min(1), return_in: z.number().int().min(2),
});
const treatment = z.object({
  cast: z.array(z.object({
    id: Id, name: field, role: field, want: field, private_stake: field, voice: field, sample: field,
  })).min(1).max(24),
  sequences: z.array(z.object({
    title: field, pressure: field, turn: field,
    scene_count: z.number().int().min(1).max(18).optional(),
    handoff: z.string().optional(),
  })).min(1).max(24),
  callbacks: z.array(returnBeat).max(6).optional(),
}).refine((o) => new Set(o.cast.map((c) => c.id)).size === o.cast.length, 'Give each cast member a distinct slug ID.')
  .refine((o) => !o.callbacks || (new Set(o.callbacks.map((c) => c.id)).size === o.callbacks.length &&
    o.callbacks.every((c) => c.plant_in < c.return_in && c.return_in <= o.sequences.length)),
    'Callbacks need unique IDs, planted in an earlier sequence and paid off in a later one. Use 1-based sequence numbers.');
// An alternative is a possible piece of film, never scripted dialogue or
// instructions to the actor. Only the selected events can leave the planner.
const throughline = z.object({ choice: field, consequence: field, return: field });
const movement = treatment.shape.sequences.element.extend({
  span: z.enum(['compact', 'regular', 'expansive']),
});
export const FilmOutline = treatment.safeExtend({
  throughline: throughline.optional(),
  sequences: z.array(movement.partial({ span: true })).min(1).max(24),
});
export type FilmOutline = z.infer<typeof FilmOutline>;
export type FilmPlanInput = { direction?: string; pages: number; sequences: number; genre: string };

/** Keep the tiny, one-to-three-page form light. A single continuous
 * sequence can still have two very different ways of ending. */
export function exploreFilmTurn(count: number, pages?: number) {
  return count > 1 || (pages ?? 0) > 3;
}

/** Put known cardinalities in the schema as well as the prose. A refinement
 * alone is invisible to structured-output decoders. */
export function filmOutlineContract(count: number, pages?: number, characterLed = false): z.ZodType<FilmOutline> {
  const callbacks = z.array(returnBeat).max(count === 1 ? 0 : 6).optional();
  if (characterLed && exploreFilmTurn(count, pages)) {
    // Shapes are decoded in this order. Try the two paths before committing
    // to the treatment. Discard the unused one even from the recovery file.
    return z.object({
      alternatives: z.array(throughline).length(2).refine(([a, b]) => !a || !b ||
        JSON.stringify(a).toLowerCase() !== JSON.stringify(b).toLowerCase(), 'Try two different progressions.'),
      select: z.enum(['first', 'second']),
      ...treatment.shape, sequences: z.array(count > 1 ? movement : treatment.shape.sequences.element).length(count), callbacks,
    }).transform(({ alternatives, select, ...film }): FilmOutline => ({
      ...film, throughline: alternatives[select === 'first' ? 0 : 1],
    })).pipe(FilmOutline);
  }
  const schema = treatment.safeExtend({
    sequences: z.array(treatment.shape.sequences.element).length(count, 'Return exactly ' + count + ' sequences.'),
    callbacks,
  });
  // A short with no specified cuts should not inherit the feature-film
  // scene density. Keep an explicit montage or change of scene intact.
  return count === 1 && pages !== undefined && pages <= 3 ? schema.transform((o) => ({
    ...o, sequences: o.sequences.map((s) => ({ ...s, scene_count: s.scene_count ?? 1 })),
  })) : schema;
}

export const FilmSequence = z.object({
  scenes: z.array(z.object({
    heading: field.refine((s) => isSlugLine(s) && /\s[-–—]\s*\S+/.test(s) && !s.includes('\n'), 'Use INT. or EXT. LOCATION - TIME on one line.'),
    title: field,
    cast: z.array(Id).min(1),
    heard_only: z.array(Id).optional(),
    pressure: field,
    unsaid: z.string(),
    turn: field,
    size: z.enum(['glimpse', 'brief', 'standard', 'extended']),
    callbacks: z.array(Id).optional(),
  })).min(1).max(18),
});
export type FilmSequence = z.infer<typeof FilmSequence>;
export type FilmSequenceInput = { outline: FilmOutline; index: number; pages: number; count: number };

/** A sequence can be planned independently, but both ends of a promise must land on a card. */
export function sequenceContract({ outline, index, count }: FilmSequenceInput, explicitVoices = false) {
  const known = new Set(outline.cast.map((c) => c.id));
  const ids = (outline.callbacks ?? []).filter((c) => c.plant_in === index + 1 || c.return_in === index + 1).map((c) => c.id);
  const castId = z.enum([...known], { error: 'Use only the cast IDs supplied.' });
  const scene = FilmSequence.shape.scenes.element.extend({
    // A model must decide who is present. Older cards and practice agents can
    // still omit the field when the whole cast is in the room.
    cast: z.array(castId).min(1), heard_only: explicitVoices ? z.array(castId) : z.array(castId).optional(),
    callbacks: z.array(ids.length ? z.enum(ids) : Id).max(ids.length).optional(),
  });
  // Some models return visible and audible participants as disjoint
  // sets. All IDs have already passed the cast enum. A voice is in this
  // scene by definition, so reconcile the two lists without another call.
  const card = explicitVoices ? scene.transform((s) => s.heard_only?.length
    ? { ...s, cast: [...new Set([...s.cast, ...s.heard_only])], heard_only: [...new Set(s.heard_only)] } : s) : scene;
  const schema = FilmSequence.extend({ scenes: z.array(card).length(count, 'Return exactly ' + count + ' scene cards.') })
    .refine((o) => o.scenes.every((s) => !s.heard_only || s.heard_only.every((id) => s.cast.includes(id))), 'Include every offscreen voice in the cast of its scene.')
    .refine((o) => {
      const placed = o.scenes.flatMap((s) => s.callbacks ?? []);
      return placed.length === ids.length && ids.every((id) => placed.includes(id));
    }, ids.length ? 'Assign each of these callback IDs to exactly one scene here: ' + ids.join(', ') : 'Leave the callback lists empty.');
  return { schema, ids };
}

/** Reconcile independently planned sequences before any cards are saved.
 * This pass cannot re-order locations, rename people or lose a callback. */
export type FilmPlanCards = {
  outline: FilmOutline;
  scenes: (FilmSequence['scenes'][number] & { id: string })[];
};
export type FilmChallengeInput = FilmPlanCards & { pages: number; continuity?: string; premise?: string };
export const FilmChallenge = z.object({
  brief_quote: field.min(8).max(240).optional(),
  risks: z.array(z.object({
    kind: FilmQuestionKind, setup: Id, decision: Id, quote: field.max(220), question: field.max(280),
  })).max(12),
  pace: z.array(FilmPace.extend({ from: Id })).max(4),
});
export type FilmChallenge = z.infer<typeof FilmChallenge>;

export function storyLimits(pages: number) {
  return { risks: Math.min(12, Math.ceil(pages / 6)), pace: Math.min(4, Math.floor(pages / 8)) };
}

export function challengeContract({ scenes, pages, premise }: FilmChallengeInput, protectPromise = false) {
  const limits = storyLimits(pages);
  const at = new Map(scenes.map((s, i) => [s.id, i]));
  const compact = (s: string) => s.replace(/\s+/g, ' ').trim();
  const message = 'Use at most ' + limits.risks + ' questions and ' + limits.pace + ' pacing changes.';
  // On a short, give the decoder all available IDs. Avoid repeating an
  // entire feature's worth of IDs in each of four fields.
  const scene = at.size && at.size <= 24 ? z.enum([...at.keys()]) : Id;
  const canQuote = scenes.some((s) => [s.pressure, s.turn].some((text) => compact(text).length >= 8));
  const request = compact(premise ?? '');
  const quote = FilmChallenge.shape.brief_quote;
  return FilmChallenge.extend({
    // Anchor the audience question in the author's own words before showing
    // the planner a possible solution. A card can drift from the brief.
    brief_quote: protectPromise && request.length >= 8 ? quote.unwrap() : quote,
    risks: z.array(FilmChallenge.shape.risks.element.extend({ setup: scene, decision: scene }))
      .min(protectPromise && canQuote ? 1 : 0, 'Protect the central action with one audience question.').max(limits.risks, message),
    pace: z.array(FilmChallenge.shape.pace.element.extend({ from: scene, to: scene })).max(limits.pace, message),
  })
    .refine(({ brief_quote }) => !brief_quote || (compact(brief_quote).length >= 8 && request.includes(compact(brief_quote))),
      'In brief_quote copy 8–240 consecutive characters from the author’s premise, without changes.')
    .refine(({ risks }) => risks.every((r) => at.has(r.setup) && at.has(r.decision) && at.get(r.setup)! <= at.get(r.decision)!),
      'Use existing scene IDs. The setup must come before or in the decision scene.')
    .refine(({ risks }) => risks.every((r) => {
      const text = compact(r.quote);
      return text.length >= 8 && scenes.some((s) => (s.id === r.setup || s.id === r.decision) &&
        [s.pressure, s.turn].some((line) => compact(line).includes(text)));
    }), 'Quote at least eight consecutive characters exactly from pressure or turn in one of the two named scenes.')
    .refine(({ risks }) => new Set(risks.map((r) => compact(r.question))).size === risks.length,
      'Ask each question once.')
    .refine(({ pace }) => {
      const ids = pace.flatMap((p) => [p.from, p.to]);
      return ids.every((id) => at.has(id)) && new Set(ids).size === ids.length;
    }, 'Use existing, distinct scene IDs in pacing changes. Use a scene at most once.');
}

export type FilmDevelopmentInput = FilmPlanCards & {
  brief_quote?: string;
  continuity?: string;
  risks?: (FilmChallenge['risks'][number] & { id: string })[];
  pace?: FilmChallenge['pace'];
};

export const FilmDevelopment = z.object({
  resolutions: z.array(z.object({
    id: Id, show_by: Id.optional(), show: field.max(180), show_action: z.boolean().optional(),
    consequence_by: Id.optional(), consequence: field.max(180), consequence_action: z.boolean().optional(),
  })).max(12).optional(),
  facts: z.array(field).max(8),
  revisions: z.array(z.object({
    id: Id, reason: field, pressure: field, unsaid: z.string(), turn: field,
  })).max(16),
});
export type FilmDevelopment = z.infer<typeof FilmDevelopment> & {
  /** Derived from the final cards. Never take these addresses on trust. */
  placements?: { id: string; setup: string; decision: string }[];
};

/** The first reader suggests *where to look*. Development can solve a
 * problem elsewhere, even within one scene. Bind each test to its actual
 * event, using the final visible directions only. A near match, private
 * motive or deleted turn must never move a check onto somebody's pages. */
function anchorActions(input: FilmDevelopmentInput, data: FilmDevelopment, ctx: z.RefinementCtx) {
  const normal = (s: string) => s.normalize('NFC').replace(/[’‘]/g, "'").replace(/[“”]/g, '"')
    .replace(/\s+/g, ' ').trim().toLowerCase();
  // A suffix of "repays the debt" cannot locate "pays the debt".
  const matches = (line: string, value: string) => {
    if (line === value) return true;
    if (value.length < 8) return false;
    const inside = (a: string, b: string) => /[\p{Script=Latin}\p{N}]$/u.test(a) && /^[\p{Script=Latin}\p{N}]/u.test(b);
    for (let at = line.indexOf(value); at >= 0; at = line.indexOf(value, at + 1)) {
      if (!inside(line.slice(0, at), value) && !inside(value, line.slice(at + value.length))) return true;
    }
    return false;
  };
  const final = input.scenes.map(({ id, pressure, turn }) => {
    const card = data.revisions.find((r) => r.id === id) ?? { pressure, turn };
    return { id, fields: [normal(card.pressure), normal(card.turn)] };
  });
  return (data.resolutions ?? []).flatMap(({ id, show, consequence }, index) => {
    function find(part: 'show' | 'consequence', text: string) {
      const value = normal(text);
      const hits = final.filter((s) => s.fields.some((line) => matches(line, value)));
      if (hits.length === 1) return hits[0];
      ctx.addIssue({ code: 'custom', path: ['resolutions', index, part],
        message: id + ' matches ' + hits.length + ' final cards. Copy one distinctive action exactly from the final pressure or turn. If needed, revise the card first.' });
    }
    const setup = find('show', show);
    const decision = find('consequence', consequence);
    if (!setup || !decision) return [];
    if (final.indexOf(setup) > final.indexOf(decision))
      ctx.addIssue({ code: 'custom', path: ['resolutions', index], message: id + ' puts the consequence before the cause. Use viewing order.' });
    if (normal(show) === normal(consequence))
      ctx.addIssue({ code: 'custom', path: ['resolutions', index], message: id + ' needs a different action for the consequence.' });
    return [{ id, setup: setup.id, decision: decision.id }];
  });
}

export function developmentContract(input: FilmDevelopmentInput, forModel = false, characterLed = false) {
  const ids = new Set(input.scenes.map((s) => s.id));
  const expected = input.risks?.map((r) => r.id) ?? [];
  const anchor = characterLed && ids.size > 1 && !!expected.length;
  const cast = new Map(input.scenes.map((s) => [s.id, s.cast]));
  const voices = new Map(input.scenes.map((s) => [s.id, s.heard_only ?? []]));
  const message = 'Resolve each question ID exactly once: ' + (expected.join(', ') || 'none') + '.';
  const performer = (part: 'setup' | 'decision') => {
    const choices = new Set(anchor ? input.scenes.flatMap((s) => s.cast) : input.risks?.flatMap((q) => cast.get(q[part]) ?? []));
    return (choices.size ? z.enum([...choices]) : Id).optional();
  };
  const resolution = FilmDevelopment.shape.resolutions.unwrap().element.extend({
    id: expected.length ? z.enum(expected) : Id,
    show_by: performer('setup'), consequence_by: performer('decision'),
  });
  const revisions = FilmDevelopment.shape.revisions.max(Math.min(16, ids.size));
  const shape = {
    // There is no continuity between cuts to invent for a single scene.
    // User-entered continuity lives in project settings and is unaffected.
    facts: forModel && input.scenes.length === 1 ? z.array(field).max(0) : FilmDevelopment.shape.facts,
    revisions,
    resolutions: expected.length ? z.array(resolution, { error: message }).length(expected.length, message)
      : z.array(resolution).max(0, message).optional(),
  };
  // In the anchored version decode the revisions before asking the model
  // to copy anything from them. Keep the original decoder order otherwise.
  const schema = anchor ? z.object(shape) : FilmDevelopment.extend(shape);
  return schema.refine((d) => d.revisions.every((r) => ids.has(r.id)) &&
    new Set(d.revisions.map((r) => r.id)).size === d.revisions.length, 'Use each supplied scene ID at most once.')
    .refine((d) => (d.resolutions?.length ?? 0) === expected.length && expected.every((id) => d.resolutions?.some((r) => r.id === id)),
      message)
    .transform((d, ctx): FilmDevelopment => anchor ? { ...d, placements: anchorActions(input, d, ctx) } : d)
    .refine((d) => d.resolutions?.every((r) => {
      const q = (d.placements ?? input.risks)?.find((q) => q.id === r.id);
      return q && (!r.show_by || cast.get(q.setup)?.includes(r.show_by)) &&
        (!r.consequence_by || cast.get(q.decision)?.includes(r.consequence_by));
    }) ?? true, 'Use cast IDs present at the relevant moment. Omit the performer for a shared action or event.')
    .refine((d) => d.resolutions?.every((r) => {
      const q = (d.placements ?? input.risks)?.find((q) => q.id === r.id);
      return q && !(r.show_action && r.show_by && voices.get(q.setup)?.includes(r.show_by)) &&
        !(r.consequence_action && r.consequence_by && voices.get(q.decision)?.includes(r.consequence_by));
    }) ?? true, 'A heard_only performer cannot be seen doing a physical action. Use an audible response or put the action with someone visible.')
    .refine((d) => d.resolutions?.every((r) => r.show !== r.consequence) ?? true,
      'A consequence needs a different action from its cause.');
}

export const FilmRead = z.object({
  continuity: field,
  conflicts: z.array(z.object({ quote: field, evidence: field, correction: field })).max(2).optional(),
  edits: z.array(z.object({
    quote: field, reason: field, replacement: z.string(),
  })).max(4),
});
const assessment = z.enum(['shown', 'gap', 'unclear']);
export type FilmRead = z.infer<typeof FilmRead> & {
  assessment?: Record<string, z.infer<typeof assessment>>;
  /** An exact excerpt the existing reader would defend. Empty means none. */
  keep?: string;
};

/** The existing scene editor reads independently of the evidence finder.
 * A missing action can be a reason to redraft only when both see the gap. */
export function filmReadContract(checks?: FilmCheck[], characterLed = false): z.ZodType<FilmRead> {
  // Make a model answer the continuity question even when it has found
  // every requested event. An empty array is a valid answer.
  const normal = FilmRead.required({ conflicts: true });
  // Spend one of the four suggestion slots on identifying a discovery.
  const review = characterLed ? normal.extend({
    // Providers can omit string length constraints. The page lookup discards
    // an overlong quote locally instead of retrying an otherwise useful read.
    keep: z.string(), edits: FilmRead.shape.edits.max(3),
  }) : normal;
  if (!checks?.length) return review;
  return review.extend({
    assessment: z.strictObject(Object.fromEntries(checks.map((c) => [c.id, assessment]))),
  });
}

/** A rehearsal is restricted to numbered speech lines in the original scene. */
export const FilmRehearsal = z.object({
  changes: z.array(z.object({ line: z.number().int().positive(), speech: field })).max(20),
});
export type FilmRehearsal = z.infer<typeof FilmRehearsal>;

export const FilmCoverage = z.object({
  strongest: field,
  arc: field,
  ending: field,
  priorities: z.array(z.object({
    scene: Id, category: z.enum(['listening', 'voice', 'subtext', 'pacing', 'action', 'continuity', 'payoff']),
    quote: field, problem: field, direction: field,
  })).max(12),
});
export type FilmCoverage = z.infer<typeof FilmCoverage>;

export type FilmCheck = {
  id: string; task: string; performer?: string; action_only?: boolean;
  /** A distinct first name or introduced nickname, also used as the cast ID. */
  shortCue?: string;
  source?: { scene: string; quote: string; speaker?: string; context?: string }; after?: string;
  /** The writer and scene editor see the reason the consequence matters.
   * The separate evidence lookup must still locate the literal action. */
  question?: string;
};

export function matchesFilmSpeaker(check: FilmCheck, speaker: string) {
  const cue = cueName(speaker);
  return !check.performer || cue === cueName(check.performer) || cue === check.shortCue;
}

/** Keep this read separate from dialogue notes and private continuity.
 * Each ID is a required property, even if the model found nothing. */
const finding = z.object({
  line: z.number().int().nonnegative(), event: field.max(200), result: z.enum(['shown', 'partial', 'absent', 'contradicted']),
});
export type FilmEvidence = {
  id: string; quote: string; reason: string; verdict: z.infer<typeof finding>['result']; line?: number; start?: number;
};
export type FilmEvidenceInput = { id: string; checks: FilmCheck[]; body: string };
export function filmEvidenceContract(checks: FilmCheck[], count: number, actions?: number[]) {
  // A bounded number keeps the schema small even for a long scene
  // with several questions. Zero means no relevant passage.
  const item = finding.extend({ line: finding.shape.line.max(count) });
  // An action-only test cannot be satisfied by a line of dialogue.
  // Stay within providers' enum limits. The engine also checks the source
  // kind, including for larger scenes and portable text-only adapters.
  const physical = actions && actions.length && actions.length < count &&
    (actions.length + 1) * checks.length < 700 ? finding.extend({ line: z.literal([0, ...actions]) }) : item;
  return z.strictObject(Object.fromEntries(checks.map((c) => [c.id, c.action_only ? physical : item]))).refine((r) =>
    // A reader reporting an objection without a citation supplies no
    // evidence. Surface it as unchecked instead of paying to repeat it.
    Object.values(r).every((e) => e.result === 'absent' ? e.line === 0 : e.result !== 'shown' || e.line > 0),
    'Use 0 for absent. Choose a listed number to establish an event.');
}

export type FilmSceneInput = {
  creative?: string;
  /** The working directions are still the planner's, with no author edits. */
  openStaging?: true;
  /** Spoken words since an actual recent on-screen clock reading. */
  clock?: string;
  checks?: FilmCheck[];
  pace?: string;
  id: string;
  heading: string;
  cast: { name: string; role: string; voice: string; example: string; entrance?: boolean; heard_only?: boolean }[];
  pressure: string;
  turn: string;
  unsaid: string;
  sequence?: string;
  continuity?: string;
  /** The unedited private fact list supplied by development. */
  plannedFacts?: boolean;
  callbacks?: string[];
  /** A few prior performances from this cast. Rhythm samples, never shared knowledge. */
  voices?: { scene: string; speaker: string; line: string; follows?: { speaker: string; line: string } }[];
  /** Verbatim evidence from earlier scenes for details that summaries can omit. */
  details?: string[];
  /** Motives on earlier cards. Characters have no automatic access to them. */
  privateContext?: string[];
  previous: string;
  story: string[];
  next: string;
  position: string;
  rows: number;
  /** A fresh performance of the same scene with fewer instructions. */
  alternate?: boolean;
  /** Only present for a requested revision or a measured repair. */
  draft?: string;
  /** May accompany a fresh take after two misses in the same direction. */
  direction?: string;
};

export interface FilmAgents {
  filmOutline(input: FilmPlanInput): Promise<FilmOutline>;
  filmSequence(input: FilmSequenceInput): Promise<FilmSequence>;
  filmChallenge(input: FilmChallengeInput): Promise<FilmChallenge>;
  filmDevelop(input: FilmDevelopmentInput): Promise<FilmDevelopment>;
  filmWrite(input: FilmSceneInput, opts?: { onText?: (text: string) => void }): Promise<string>;
  filmEvidence(input: FilmEvidenceInput): Promise<FilmEvidence[]>;
  filmRead(input: { scene: FilmSceneInput; body: string; flags: string[] }): Promise<FilmRead>;
  filmRehearse(input: { scene: FilmSceneInput; source: string; direction: string }): Promise<FilmRehearsal>;
  filmCoverage(input: { pages: number; target?: number; scenes: { id: string; body: string }[] }): Promise<FilmCoverage>;
}
