import { describe, expect, it } from 'vitest';
import { AdaptiveSettings, Book, Intent, mapLimit, pickSamples, runStylePasses, tail, withoutOrnament, writerContext, type SpanEdit } from '@quillgon/core';
import { ModelAdapter, ModelSuite, ScriptedSuite, parseWriterText, proseStream, QUESTIONS_MARKER, type Backend, type RawRequest, type UsageRecord } from '../src/index.js';
import { fixtureEngine, fixtureExtractor } from './helpers.js';

function backend(reply: (req: RawRequest) => string): Backend & { requests: RawRequest[] } {
  const requests: RawRequest[] = [];
  return {
    provider: 'openai',
    requests,
    async call(req) {
      requests.push({ ...req, onText: undefined });
      const text = reply(req);
      // Stream in small pieces, the way a real backend does.
      if (req.onText) for (let i = 0; i < text.length; i += 7) req.onText(text.slice(i, i + 7));
      return { text, inputTokens: 100, outputTokens: 50, model: req.config.model };
    },
  };
}

const edit = (e: Partial<SpanEdit> & Pick<SpanEdit, 'find' | 'replace'>): SpanEdit => ({ category: 'cliche', reason: '', ...e });

describe('the writer answers in plain text', () => {
  it('splits prose from questions and strips a stray code fence', () => {
    expect(parseWriterText('One.\n\nTwo.')).toEqual({ prose: 'One.\n\nTwo.', needs_decision: [] });
    const out = parseWriterText(`\`\`\`\nOne.\n\nTwo.\n\`\`\`\n${QUESTIONS_MARKER}\n- What is the boat called?\n2. Who owns the net loft?\n`);
    expect(out.prose).toBe('One.\n\nTwo.');
    expect(out.needs_decision).toEqual(['What is the boat called?', 'Who owns the net loft?']);
  });

  it('streams the prose so far and never shows the questions marker', () => {
    const seen: string[] = [];
    const s = proseStream((t) => seen.push(t));
    const full = `She went down to the quay.\n\nNobody was there.\n${QUESTIONS_MARKER}\nWhat is the boat called?`;
    for (let i = 0; i < full.length; i += 5) s.push(full.slice(i, i + 5));
    expect(seen.length).toBeGreaterThan(2);
    expect(seen.every((t) => !t.includes('===') && !t.includes('boat called'))).toBe(true);
    expect(seen.at(-1)).toBe('She went down to the quay.\n\nNobody was there.\n');
    s.reset();
    expect(seen.at(-1)).toBe('');
  });

  it('lets adaptive fiction find its own length unless word targets are explicitly requested', async () => {
    const { store } = await fixtureEngine();
    try {
      const b = backend(() => 'A loose thread snagged on her cuff.');
      const book = () => ({ ...store.book, models: {} });
      const writer = new ModelSuite(new ModelAdapter({ openai: b }, book), { book, intent: () => store.project.intent });
      for (const options of [{}, { enabled: true }, { enabled: true, length: true }]) {
        store.updateBook({ adaptive: AdaptiveSettings.parse(options) });
        const context = writerContext(store.project, 's01', store.index);
        await writer.write({ ...context, target_words: 1739 });
      }
      const prompts = b.requests.map((r) => JSON.stringify(r.messages));
      expect(prompts[0]).toContain('about 1739 words');
      expect(prompts[1]).not.toContain('1739');
      expect(prompts[2]).toEqual(prompts[0]);
    } finally { store.close(); }
  });

  it('sends no schema and no format instruction, streams, and logs how long the call took', async () => {
    const usage: UsageRecord[] = [];
    const b = backend(() => 'The tide was out.');
    const a = new ModelAdapter({ openai: b }, () => Book.parse({ title: 'T' }), (u) => usage.push(u));
    const chunks: string[] = [];
    const text = await a.completeText({ agent: 'writer.write', tier: 'frontier', system: 'S', messages: [{ role: 'user', content: 'Q' }], onText: (d) => chunks.push(d) });
    expect(text).toBe('The tide was out.');
    expect(chunks.join('')).toBe(text);
    expect(b.requests[0].jsonSchema).toBeUndefined();
    expect(b.requests[0].system).toBe('S');
    expect(usage[0]).toMatchObject({ agent: 'writer.write', ok: true });
    expect(typeof usage[0].ms).toBe('number');
  });

  it('the suite writes through the text path at medium effort, and judges at low', async () => {
    const { store } = await fixtureEngine();
    const b = backend((req) => (req.jsonSchema ? '{"winner":"tie","reason":"same"}' : `Mara waited.\n${QUESTIONS_MARKER}\nWhat is the boat called?`));
    const suite = new ModelSuite(new ModelAdapter({ openai: b }, () => store.book), { book: () => store.book, intent: () => store.project.intent });
    const seen: string[] = [];
    const out = await suite.write(writerContext(store.project, 's03', null), { onText: (t) => seen.push(t) });
    expect(out).toEqual({ prose: 'Mara waited.', needs_decision: ['What is the boat called?'] });
    expect(seen.at(-1)).toBe('Mara waited.');
    expect(b.requests[0].config.effort).toBe('medium');
    expect(b.requests[0].system).not.toContain('JSON Schema');
    await suite.judge({ task: 't', criteria: [], a: 'a', b: 'b', reference: '' });
    expect(b.requests[1].config.effort).toBe('low');
  });

  it('a book can set an effort per agent and a model just for the writer', async () => {
    const book = Book.parse({ title: 'T', efforts: { judge: 'high' }, models: { writer: { provider: 'openai', model: 'fiction-tuned-1' } } });
    const b = backend((req) => (req.jsonSchema ? '{"winner":"a","reason":"x"}' : 'Prose.'));
    const suite = new ModelSuite(new ModelAdapter({ openai: b }, () => book), { book: () => book, intent: () => Intent.parse({}) });
    const { store } = await fixtureEngine();
    await suite.write(writerContext(store.project, 's03', null));
    await suite.judge({ task: 't', criteria: [], a: 'a', b: 'b', reference: '' });
    expect(b.requests[0].config.model).toBe('fiction-tuned-1');
    expect(b.requests[1].config).toMatchObject({ model: 'gpt-6.1-sol', effort: 'high' });
  });
});

describe('what the writer is shown', () => {
  it('gets no banned list, only the end of the previous scene, and similar scenes as summaries', async () => {
    const { store } = await fixtureEngine();
    store.saveStyleSheet({ never: ['tapestry'] });
    const ctx = writerContext(store.project, 's03', store.index);
    expect(ctx).not.toHaveProperty('banned_patterns');
    expect(ctx.style_rules.join(' ')).not.toContain('tapestry');
    const prev = store.scene('s02').prose!.body;
    expect(ctx.previous_tail!.length).toBeLessThan(prev.length);
    expect(prev.endsWith(ctx.previous_tail!.split('\n\n').at(-1)!)).toBe(true);
    for (const s of ctx.similar_scenes) expect(s.summary.length).toBeLessThan(400);
  });

  it('keeps whole paragraphs from the end of a scene', () => {
    const text = Array.from({ length: 10 }, (_, i) => `Paragraph ${i} ${'word '.repeat(60)}`.trim()).join('\n\n');
    const t = tail(text, 130);
    expect(t.startsWith('[…]')).toBe(true);
    expect(t).toContain('Paragraph 9');
    expect(t).not.toContain('Paragraph 5');
  });

  it('rotates a large samples file and prefers samples unlike the scene', () => {
    const topics = ['harbour boats nets tide', 'kitchen bread oven flour', 'train station platform whistle', 'garden roses spade soil', 'school desk chalk bell', 'church pews hymn organ', 'market stalls fish coins', 'mine shaft lamp coal'];
    const raw = topics.map((t, i) => `## Sample ${i}\n\n${`${t} `.repeat(120)}`).join('\n\n');
    const a = pickSamples(raw, 'harbour boats nets tide', 0, 3000, 3);
    const b = pickSamples(raw, 'harbour boats nets tide', 2, 3000, 3);
    expect(a).not.toContain('Sample 0');
    expect(a).not.toBe(b);
    expect(a.length).toBeLessThanOrEqual(3010);
    expect(pickSamples('short file', 'anything', 0)).toBe('short file');
  });
});

describe('tidying rounds', () => {
  it('at zero applies spelling and preferred words, reports outstanding issues and makes no model calls', async () => {
    const { store, agents } = await fixtureEngine();
    try {
      store.saveStyleSheet({ spelling: 'uk', prefer: [{ avoid: 'bowl', use: 'dish' }], never: ['penny'], repair_passes: 0 });
      const { prose, report } = await runStylePasses(store, agents, 's03', 'The color of the bowl was that of a penny.');
      expect(prose).toBe('The colour of the dish was that of a penny.');
      expect(report.autoFixes).toBe(2);
      expect(report.remaining).toContainEqual(expect.objectContaining({ rule: 'never', text: 'penny' }));
      expect(report.rounds).toEqual([]);
      expect(agents.calls).toEqual([]);
    } finally { store.close(); }
  });

  it('prices only the enabled rounds for a new planned draft, including both orders for each comparison', async () => {
    const { store, engine } = await fixtureEngine();
    try {
      store.saveStructure({ acts: [] });
      for (const rounds of [0, 1, 2, 4]) {
        store.saveStyleSheet({ repair_passes: rounds });
        const { lines, scenes_to_write: scenes } = engine.estimate();
        expect(scenes).toBeGreaterThan(0);
        expect(lines.filter((l) => l.calls === 0)).toEqual([]);
        expect(lines.find((l) => l.stage === 'line edit')?.calls ?? 0).toBe(rounds * scenes);
        expect(lines.find((l) => l.stage === 'judging the edit')?.calls ?? 0).toBe(2 * rounds * scenes);
        expect(lines.find((l) => l.stage === 'extraction')?.calls).toBe(scenes);
      }
    } finally { store.close(); }
  });
});

describe('one line-edit pass: style, habits and voice together', () => {
  it('records voice edits and makes no separate voice or rewrite call', async () => {
    const { store } = await fixtureEngine();
    const prose = store.scene('s03').prose!.body;
    const line = prose.match(/['‘“"]([^'’”"]{12,60})['’”"]/)![1];
    const agents = new ScriptedSuite({
      humanise: async (i) => {
        expect(i.voices.length).toBeGreaterThan(0);
        expect(i.lines.length).toBeGreaterThan(0);
        return { edits: [edit({ find: line, replace: line.slice(0, -3), category: 'voice', character: i.lines[0].character, reason: 'too formal for him' })] };
      },
      judge: async (i) => ({ winner: i.b.length < i.a.length ? 'b' : 'a', reason: 'tighter' }),
    });
    const r = await runStylePasses(store, agents, 's03', prose);
    expect(r.report.rounds[0].kept).toBe(true);
    expect(r.report.voiceFlags).toHaveLength(1);
    expect(r.report.voiceFlags[0]).toMatchObject({ line, reason: 'too formal for him' });
    expect(agents.calls.map((c) => c.method)).toEqual(['humanise', 'judge', 'judge']);
  });

  it('drops an edit that adds a figure of speech before any judge sees it', async () => {
    const edits = [edit({ find: 'The sea was grey.', replace: 'The sea was grey as if it had given up.' }), edit({ find: 'He ran like a hare.', replace: 'He ran.' })];
    expect(withoutOrnament(edits)).toEqual([edits[1]]);
    const { store } = await fixtureEngine();
    const prose = store.scene('s02').prose!.body;
    const agents = new ScriptedSuite({ humanise: async ({ prose: p }) => ({ edits: [edit({ find: p.slice(0, 25), replace: `${p.slice(0, 25)} like a dying gull,` })] }) });
    const r = await runStylePasses(store, agents, 's02', prose);
    expect(r.report.rounds[0]).toMatchObject({ applied: 0, kept: false });
    expect(agents.count('judge')).toBe(0);
    expect(r.prose).toBe(prose.trim());
  });

  it('refuses an edit that makes the scene longer', async () => {
    const { store } = await fixtureEngine();
    const prose = store.scene('s02').prose!.body;
    const agents = new ScriptedSuite({ humanise: async ({ prose: p }) => ({ edits: [edit({ find: p.slice(0, 25), replace: `${p.slice(0, 25)} ${'and then more happened '.repeat(12)}` })] }) });
    const r = await runStylePasses(store, agents, 's02', prose);
    expect(r.report.rounds[0]).toMatchObject({ kept: false, why: 'the edit made the scene longer' });
    expect(agents.count('judge')).toBe(0);
  });
});

describe('writing a scene', () => {
  it('saves the draft before polishing, and runs the line edit and the read-back together', async () => {
    const { store, engine, agents } = await fixtureEngine();
    const events: string[] = [];
    let draftOnDisk: string | undefined;
    const suite = agents as ScriptedSuite;
    const real = { humanise: suite.humanise, extract: suite.extract };
    suite.humanise = async (i) => {
      draftOnDisk ??= store.scene('s03').prose?.body;
      events.push('humanise:start');
      await new Promise((r) => setTimeout(r, 20));
      events.push('humanise:end');
      return real.humanise(i);
    };
    suite.extract = async (i) => {
      events.push('extract:start');
      return real.extract(i);
    };
    const texts: string[] = [];
    const r = await engine.pipeline.writeScene('s03', { onText: (t) => texts.push(t) });
    expect(texts.length).toBeGreaterThan(0);
    expect(draftOnDisk).toBe(texts.at(-1)!.trim());
    expect(events.indexOf('extract:start')).toBeLessThan(events.indexOf('humanise:end'));
    expect(r).toMatchObject({ drafts: 1, superseded: false });
    expect(store.scene('s03').prose!.meta.last_extracted).toBeTruthy();
  });

  it('keeps the author’s text when they edit the draft while it is being polished', async () => {
    const { store, engine, agents } = await fixtureEngine();
    (agents as ScriptedSuite).humanise = async () => {
      store.saveProse('s03', 'I changed my mind about this scene.', 'author');
      return { edits: [] };
    };
    const r = await engine.pipeline.writeScene('s03');
    expect(r.superseded).toBe(true);
    expect(store.scene('s03').prose!.body).toBe('I changed my mind about this scene.');
  });

  it('writes several drafts of a key scene when the book asks, and keeps the first unless another clearly wins', async () => {
    const { store, engine, agents } = await fixtureEngine();
    store.saveBook({ ...store.book, writing: { key_scene_drafts: 3 } });
    const suite = agents as ScriptedSuite;
    let n = 0;
    suite.write = async () => ({ prose: `Draft ${n++}. ${'Words here. '.repeat(30)}`, needs_decision: [] });
    suite.judge = async (i) => ({ winner: i.a.startsWith('Draft 2') ? 'a' : i.b.startsWith('Draft 2') ? 'b' : 'tie', reason: 'x' });
    suite.humanise = async () => ({ edits: [] });
    suite.extract = fixtureExtractor(store);
    const first = store.order()[0];
    expect(engine.pipeline.isKeyScene(first)).toBe(true);
    const r = await engine.pipeline.writeScene(first);
    expect(r.drafts).toBe(3);
    expect(store.scene(first).prose!.body.startsWith('Draft 2')).toBe(true);
    // Three drafts, every pair judged both ways.
    expect(n).toBe(3);
  });
});

describe('planning in parallel', () => {
  it('asks for the three structures in three calls and survives one failing', async () => {
    const { store } = await fixtureEngine();
    const alt = (kind: string) => ({ alternative: { label: kind, kind, rationale: 'r', acts: [{ id: 'act-1', title: 'One', chapters: [{ id: 'ch-1', title: 'C', summary: 's', scene_count: 2 }] }], threads: [], characters: [{ bio: { id: 'mara', name: 'Mara' } }] }, needs_decision: ['q'] });
    const b = backend((req) => {
      const kind = /kind "(\w+)"/.exec(req.messages[0].content)![1];
      if (kind === 'wildcard') throw Object.assign(new Error('bad request'), { status: 400 });
      return JSON.stringify(alt(kind));
    });
    const suite = new ModelSuite(new ModelAdapter({ openai: b }, () => store.book), { book: () => store.book, intent: () => store.project.intent });
    const out = await suite.structures({ intent: store.project.intent, plot_points: [], cast: [], target_words: 12000, avoid: [] });
    expect(b.requests).toHaveLength(3);
    expect(out.alternatives.map((a) => a.kind)).toEqual(['obvious', 'unexpected']);
    expect(out.alternatives[0].characters[0].voice.sample_lines).toEqual([]);
    expect(out.needs_decision).toEqual(['q']);
  });

  it('runs at most the given number at once and keeps order', async () => {
    let running = 0;
    let peak = 0;
    const out = await mapLimit([5, 1, 4, 2, 3], 2, async (x) => {
      peak = Math.max(peak, ++running);
      await new Promise((r) => setTimeout(r, x));
      running--;
      return x * 2;
    });
    expect(out).toEqual([10, 2, 8, 4, 6]);
    expect(peak).toBe(2);
  });
});
