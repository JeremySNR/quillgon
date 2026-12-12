import { describe, expect, it } from 'vitest';
import { fixedFigures, pronounOf, proofMarkdown, sceneOrder, writerContext } from '@quillgon/core';
import { writer } from '../src/index.js';
import { fixtureEngine, fixtureExtractor } from './helpers.js';

describe('what must not drift between scenes', () => {
  it("reads he, she or they from a character's own sheet, and says nothing when it is unclear", () => {
    expect(pronounOf({ name: 'Sereth', want: 'Make his credibility carry the peace.', wound: 'He carries command responsibility.' })).toBe('he');
    expect(pronounOf({ name: 'Ines', arc: 'She counts votes. Her promise binds her.', goals: ['Keep her word.'] })).toBe('she');
    expect(pronounOf({ name: 'Ossel', role: 'A delegate. They speak for a whole people; their vote is not their own.' })).toBe('they');
    expect(pronounOf({ name: 'Rima', role: 'Compact chair.' })).toBe('');
    expect(pronounOf({ name: 'Neri', relationship: 'He admires her; she trusts him.' })).toBe('');
  });

  it('keeps the facts that carry a figure or a date, the newest when there are many', () => {
    const facts = ['The grant expires Friday.', 'Rima dislikes Calloway.', 'Admission needs 151 of 300 votes.', 'Twelve days remain.'];
    expect(fixedFigures(facts)).toEqual(['The grant expires Friday.', 'Admission needs 151 of 300 votes.', 'Twelve days remain.']);
    expect(fixedFigures(facts, 2)).toEqual(['Admission needs 151 of 300 votes.', 'Twelve days remain.']);
  });

  it("puts the people and the earlier scenes' openings in the writer's brief", async () => {
    const { store } = await fixtureEngine();
    const order = sceneOrder(store.project);
    const written = order.filter((id) => store.project.scenes.get(id)?.prose?.body);
    const later = order[order.indexOf(written[0]) + 1];
    const input = writerContext(store.project, later, null);
    expect(input.people.length).toBeGreaterThan(0);
    expect(input.openings.length).toBeGreaterThan(0);
    const brief = writer.render(input as never);
    expect(brief).toContain('## The people in it');
    expect(brief).toContain('## How the last scenes opened');
    expect(brief).toContain(input.openings[0]);
  });
});

describe('the whole-book proofread', () => {
  it('fixes each scene the read names, leaves the rest alone, and keeps a report', async () => {
    const fixes: string[] = [];
    const { store, engine } = await fixtureEngine({
      proof: async (i) => ({
        slips: [
          { scene: i.scenes[1].id, kind: 'inconsistency', quote: 'six weeks', problem: 'The deadline was Friday in the first scene.', fix: 'Change "six weeks" to "until Friday".' },
          { scene: 'no-such-scene', kind: 'repeat', quote: '', problem: 'Not a scene.', fix: 'Nothing.' },
        ],
      }),
      reviseProse: async (i) => {
        fixes.push(i.change);
        return { prose: `${i.old_prose}\n\nFixed.`, summary: 'fixed', needs_decision: [] };
      },
    });
    (engine.agents as { extract: unknown }).extract = fixtureExtractor(store);
    const written = sceneOrder(store.project).filter((id) => store.project.scenes.get(id)?.prose?.body);
    const before = store.scene(written[0]).prose!.body;
    const r = await engine.proof();
    expect(r.slips).toHaveLength(1);
    expect(r.fixed).toEqual([written[1]]);
    expect(fixes).toHaveLength(1);
    expect(fixes[0]).toContain('until Friday');
    expect(store.scene(written[1]).prose!.body).toMatch(/Fixed\.$/);
    expect(store.scene(written[0]).prose!.body).toBe(before);
    expect(store.listReports('proof-')).toHaveLength(1);
    expect(proofMarkdown(r)).toContain('The deadline was Friday');
  });

  it('only reports when asked not to fix', async () => {
    const { store, engine, agents } = await fixtureEngine({
      proof: async (i) => ({ slips: [{ scene: i.scenes[0].id, kind: 'repeat', quote: '', problem: 'Opens on the furniture again.', fix: 'Open on the arrival.' }] }),
    });
    const id = sceneOrder(store.project).find((s) => store.project.scenes.get(s)?.prose?.body)!;
    const before = store.scene(id).prose!.body;
    const r = await engine.proof({ fix: false });
    expect(r.slips).toHaveLength(1);
    expect(r.fixed).toEqual([]);
    expect(store.scene(id).prose!.body).toBe(before);
    expect(agents.calls.some((c) => c.method === 'reviseProse')).toBe(false);
  });
});
