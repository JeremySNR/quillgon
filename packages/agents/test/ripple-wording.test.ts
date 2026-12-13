import { describe, expect, it } from 'vitest';
import { analyseImpact, mentionTerms, scenesMentioning, type CharacterBio } from '@quillgon/core';
import { fixtureEngine } from './helpers.js';

describe('ripples that change wording', () => {
  it('a new name says what changed and reaches every scene that mentions the character, not only those that list them', async () => {
    const { store } = await fixtureEngine();
    const before = structuredClone(store.project.characters.get('tom')!.bio);
    const after: CharacterBio = { ...before, name: 'Thomas Kessell' };
    const mentioned = [...scenesMentioning(store.project, mentionTerms(before)).keys()];
    const listed = store.order().filter((s) => store.scene(s).card.characters.includes('tom'));
    expect(mentioned.some((s) => !listed.includes(s))).toBe(true);
    const imp = analyseImpact(store.project, { kind: 'character', character: 'tom', field: 'bio', before, after }, null);
    expect(imp.description).toBe('"Tom Kessell" is now named "Thomas Kessell"');
    expect(imp.impacts.map((i) => i.scene)).toEqual(expect.arrayContaining(mentioned));
  });

  it('a relationship counts as a way of mentioning someone', () => {
    expect(mentionTerms({ name: 'Sibling in law', aliases: [], relationship: "Della's brother-in-law, her sister's husband, father of their children" })).toEqual(['Sibling in law', 'Sibling', 'brother-in-law']);
  });

  it("a change in words carries the author's instruction to both revisers, and revises prose where the card is fine", async () => {
    const seen: string[] = [];
    const { store, engine } = await fixtureEngine({
      reviseCard: async (i) => (seen.push(`card:${i.change}`), { action: 'no_change' as const, justification: 'The plan still holds.', needs_decision: [] }),
      reviseProse: async (i) => (seen.push(`prose:${i.change}`), { prose: i.old_prose.replace(/Tom/g, 'Thomas'), summary: 'Renamed', needs_decision: [] }),
    });
    const ripple = await engine.startRipple({ kind: 'note', text: 'Tom is called Thomas by everyone.', terms: ['Tom'] }, { instruction: 'Only in dialogue.' });
    expect(ripple.round.items.map((i) => i.scene).sort()).toEqual([...scenesMentioning(store.project, ['Tom']).keys()].sort());
    await ripple.propose();
    // Locked scenes come first as conflicts; every other one goes on to its prose.
    const open = ripple.round.items.filter((i) => i.kind === 'card');
    const scenes = open.map((i) => i.scene);
    for (const it of open) expect(it).toMatchObject({ status: 'no_change', prose: { status: 'pending' } });
    await ripple.proposeProse(scenes[0]);
    expect(ripple.item(scenes[0]).prose.after).toContain('Thomas');
    expect(seen[0]).toContain('Only in dialogue.');
    expect(seen.find((x) => x.startsWith('prose:'))).toContain('Only in dialogue.');
  });

  it('without a wording change, a card the reviser leaves alone still leaves the prose alone', async () => {
    const { store, engine } = await fixtureEngine();
    const before = structuredClone(store.project.plotPoints.get('pp-drowning')!);
    const after = store.savePlotPoint({ ...before, description: `${before.description} It was a Tuesday.` });
    const ripple = await engine.startRipple({ kind: 'plot', before, after });
    await ripple.propose();
    for (const it of ripple.round.items.filter((i) => i.status === 'no_change')) expect(it.prose.status).toBe('none');
  });
});
