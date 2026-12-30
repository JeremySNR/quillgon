import { describe, expect, it } from 'vitest';
import {
  AdaptiveSettings,
  draftProblems,
  issueKey,
  loadProject,
  mechanicalContinuity,
  type ContinuityIssue,
  type ExtractionResult,
  type Fact,
} from '@quillgon/core';
import { FIXTURE } from '../../core/test/helpers.js';
import { fixtureEngine, fixtureExtractor } from './helpers.js';

const sid = 's01';
const secret = 'walter-drowned';
const statement: Fact = { subject: 'jory', predicate: 'mentions', object: secret, confidence: 1 };
const witness: Fact = { ...statement, predicate: 'knows', subject: 'mara' };

function trial(facts: Fact[], later?: string) {
  const p = loadProject(FIXTURE).project;
  p.book.adaptive = AdaptiveSettings.parse({ enabled: true });
  const card = p.scenes.get(sid)!.card;
  card.deltas.find((d) => d.character === 'mara')!.learns = [secret];
  const issue: ContinuityIssue = {
    kind: 'unknown-fact', scene: sid, severity: 'high', character: 'jory', fact: secret,
    message: 'Jory does not know', planned: later,
  };
  const ex = { facts, output: { facts, contradictions: [] } } as unknown as ExtractionResult;
  const check = (before = new Set<string>()) => draftProblems(p, sid, before, [issue], ex);
  return { p, card, issue, ex, check };
}

describe('evidence for automatic prose repair', () => {
  it('leaves the original decision unchanged when the mode is off', () => {
    const { p, check } = trial([]);
    p.book.adaptive = undefined;
    expect(check()).toHaveLength(1);
  });

  it('a card alone cannot establish an offending line in the draft', () => {
    for (const facts of [[], [witness], [{ ...statement, subject: 'mara' }], [{ ...statement, object: 'other-fact' }]]) {
      expect(trial(facts).check()).toEqual([]);
      expect(trial(facts, 's06').check()).toEqual([]);
    }
  });

  it('defers a planned disclosure that another person registers instead of ordering its deletion', () => {
    const { check, p } = trial([statement, witness]);
    const before = structuredClone(p.characters.get('jory')!.state);
    expect(check()).toEqual([]);
    expect(p.characters.get('jory')!.state).toEqual(before);
  });

  it('a later lesson for this exact speaker still takes priority over a coincident reveal', () => {
    const { check, issue } = trial([statement, witness], 's06');
    expect(check()).toEqual([expect.stringContaining('later, in s06')]);
    expect(check(new Set([issueKey(issue)]))).toEqual([]);
  });

  it('keeps the repair for an unsolicited leak and disregards a bystander off the card', () => {
    for (const facts of [[statement], [statement, { ...witness, subject: 'absent' }], [statement, { ...witness, object: 'unrelated' }], [statement, { ...witness, confidence: .4 }]]) {
      expect(trial(facts).check()).toEqual([expect.stringContaining('must not know')]);
    }
    const missing = trial([statement, witness]);
    missing.card.reveals = [];
    expect(missing.check()).toHaveLength(1);
    const other = trial([statement, witness]);
    other.card.mentions = other.card.mentions.filter((m) => m.character !== 'jory');
    expect(other.check()).toHaveLength(1);
  });

  it('a listener who was never meant to learn the fact here cannot establish a disclosure', () => {
    const { card, check } = trial([statement, witness]);
    card.deltas = [];
    expect(check()).toEqual([expect.stringContaining('must not know')]);
  });

  it('a confirmed departure is still repaired in the same scene', () => {
    const { ex, check } = trial([]);
    ex.output.contradictions.push({ field: 'outcome', card_says: 'returns', prose_says: 'goes away' });
    expect(check()).toEqual([expect.stringContaining('goes away')]);
  });

  it('keeps the issue for the author without paying to rewrite an unmentioned clue', async () => {
    const { store, engine } = await fixtureEngine();
    store.updateBook({ adaptive: AdaptiveSettings.parse({ enabled: true }) });
    try {
      const id = 's05';
      const fact = 'the-price';
      const who = 'mara';
      const card = store.scene(id).card;
      store.saveCard({ ...card, mentions: [...card.mentions, { character: who, fact }] });
      const state = store.project.characters.get(who)!.state;
      store.saveCharacterState(who, { ...state, [id]: { ...state[id], knows: [...state[id].knows, fact] } });
      expect(mechanicalContinuity(store.project).some((x) => x.scene === id && x.fact === fact)).toBe(false);
      let rewrites = 0;
      engine.agents.extract = fixtureExtractor(store);
      engine.agents.reviseProse = async (i) => (rewrites++, { prose: i.old_prose, summary: "Only a test", needs_decision: [] });
      const result = await engine.pipeline.writeScene(id, { style: false });
      expect(mechanicalContinuity(store.project)).toContainEqual(expect.objectContaining({ scene: id, fact, character: who }));
      expect(result.fixed).toEqual([]);
      expect(rewrites).toBe(0);
    } finally {
      store.close();
    }
  });

  it('still sends a leak in the prose to the reviser when the speaker learns it later', async () => {
    const { store, engine } = await fixtureEngine();
    store.updateBook({ adaptive: AdaptiveSettings.parse({ enabled: true }) });
    try {
      const id = 's05';
      const fact = 'walter-letter';
      const who = 'mara';
      expect(store.scene('s06').card.deltas.find((d) => d.character === who)!.learns).toContain(fact);
      const extract = fixtureExtractor(store);
      let count = 0;
      engine.agents.extract = async (input) => {
        const out = await extract(input);
        out.facts = out.facts.filter((f) => f.object !== fact);
        if (!count++) out.facts.push({ ...statement, subject: who, object: fact });
        return out;
      };
      const changes: string[] = [];
      engine.agents.reviseProse = async (i) => (changes.push(i.change), { prose: i.old_prose, summary: 'Only a test', needs_decision: [] });
      const result = await engine.pipeline.writeScene(id, { style: false });
      expect(changes).toHaveLength(1);
      expect(result.fixed).toEqual([expect.stringContaining('later, in s06')]);
    } finally {
      store.close();
    }
  });
});
