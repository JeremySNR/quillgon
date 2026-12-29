import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { Engine, initProject, setAdaptive, type GraphStore } from '@quillgon/core';
import { ScriptedSuite } from '../src/index.js';

const first = 'I dried the washing around a lamp in the kitchen.';
const last = 'We never used that lamp to read by again.';
const stores: GraphStore[] = [];
afterEach(() => { for (const store of stores.splice(0)) store.close(); });

async function interview(kind: 'life-story' | 'memoir') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'q-interview-'));
  const store = await initProject(dir, { title: 'The lamp', kind, offline: true });
  stores.push(store);
  const agents = new ScriptedSuite();
  const engine = new Engine(store, agents);
  const items = [first, last, ...['offrecord', 'sensitive', 'withdrawn', 'parked', 'cut', 'other'].map((tag) =>
    'Confidential ' + tag + ' information that should never enter the next chapter through a voice sample.')];
  const stories = ['laundry', 'laundry', 'hidden', 'private', 'withdrawn', 'later', 'skip', 'another'];
  store.saveSession({ id: 'winter', started: new Date().toISOString(), turns: items.map((text, i) => ({
    role: 'author', text, story: stories[i], off_record: i === 2, undone: i === 4,
  })) });
  for (const id of new Set(stories)) {
    const index = stories.indexOf(id);
    store.saveStory({
      id, title: index ? items[index] : 'Laundry', place: 'the kitchen', when: '1974',
      chapter: index === 7 ? 'outside' : 'ch-1', sensitive: index === 3,
      status: index === 5 ? 'parked' : index === 6 ? 'cut' : 'enough',
      quotes: items.flatMap((text, n) => stories[n] === id ? [{ text, from: { session: 'winter', turn: n } }] : []),
    });
  }
  store.saveCharacter({ bio: { id: 'redacted', name: 'Confidential person', sensitive: true } });
  store.saveStructure({ acts: [{ id: 'act', title: 'First', chapters: [
    { id: 'ch-1', title: 'Laundry', summary: 'Confidential plan', stories: [...new Set(stories.slice(0, 7))], scenes: [] },
    { id: 'outside', title: 'Another day', stories: ['another'], scenes: [] },
  ] }] });
  await setAdaptive(store, { enabled: true });
  const withdraw = () => {
    const s = structuredClone(store.project.sessions.get('winter')!);
    s.turns[0].off_record = true;
    store.saveSession(s);
  };
  return { store, agents, engine, withdraw };
}

describe('adaptive life chapters', () => {
  it.each(['life-story', 'memoir'] as const)('uses scoped interview evidence for both readings and the actual %s chapter', async (kind) => {
    const { engine, agents, store } = await interview(kind);
    const votes: string[] = [];
    const compare = agents.adaptive.compare;
    agents.adaptive.compare = async (input) => {
      votes.push(input.a);
      return { ...await compare(input), winner: input.a.startsWith(first) ? 'a' : 'b' };
    };
    const [sid] = await engine.life.draftChapter('ch-1');
    expect(votes).toEqual([first + '\n\n' + last, last + '\n\n' + first]);
    const requests = agents.calls.filter((c) => c.method === 'ghostDraft');
    expect(requests).toHaveLength(1);
    expect(JSON.stringify(requests)).toContain(first);
    expect(JSON.stringify(requests)).not.toMatch(/Confidential|withdrawn|sensitive information/);
    expect(store.scene(sid).prose!.body).toContain(last);
    expect(store.scene(sid).card.stories).toEqual(['laundry']);
    expect(store.scene(sid).prose!.body).not.toContain('Confidential');
    expect(store.project.stories.size).toBe(7);
  });

  it('stops before the second reading when a recorded statement is withdrawn', async () => {
    const { store, agents, engine, withdraw } = await interview('memoir');
    let count = 0;
    const compare = agents.adaptive.compare;
    agents.adaptive.compare = async (input) => { count++; withdraw(); return compare(input); };
    await expect(engine.life.draftChapter('ch-1')).rejects.toThrow('interview sources changed');
    expect(count).toBe(1);
    expect(agents.count('ghostDraft')).toBe(0);
    expect(store.order()).toEqual([]);
    expect(store.readReport('adaptive.json')).not.toContain(first);
  });

  it.each(['withdrawal', 'foreign story'] as const)('prevents a late writer from adopting an ineligible draft after %s', async (change) => {
    const { store, agents, engine, withdraw } = await interview('life-story');
    const draft = agents.ghostDraft.bind(agents);
    agents.ghostDraft = async (input) => {
      const result = await draft(input);
      if (change === 'withdrawal') withdraw();
      else result.scenes[0].stories.push('another');
      return result;
    };
    await expect(engine.life.draftChapter('ch-1')).rejects.toThrow(/interview sources changed|outside the selected/);
    expect(store.order()).toEqual([]);
  });
});
