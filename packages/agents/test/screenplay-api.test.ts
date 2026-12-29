import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Engine, filmEvidenceScript, initProject, type FilmOutline, type FilmSequence } from '@quillgon/core';
import { createSuite, type UsageRecord } from '../src/index.js';

// Exercise the actual Responses client, streaming adapter, Zod contracts, film
// prompts and file graph. Only the transport is replaced. No external requests.
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

const examples = [
  {
    genre: 'Silent suspense', title: 'Backwash', premise: 'A free diver must prove that a wreck still contains air.',
    pressure: 'The diver is almost out of breath.', turn: 'The breathing inside the cabin pushes a bubble back.',
    heading: 'EXT. SUNKEN FERRY - DAY',
    scene: [
      'A diver flattens a palm against a bus window. The wedding band on the other side touches hers.',
      'She bites the last inch of red rubber hose. A bubble slips out.',
      'The hand inside the bus slaps at the window. The band catches on a crack.',
      'She pushes the hose through a missing bolt hole.',
      'A lungful. The hose straightens. Her cheeks go slack.',
      'Nothing comes back.',
      'She starts up. At the end of the hose her jaw jerks open.',
      'She kicks down. Winds the hose twice around her wrist.',
      'Her fist closes over the bolt hole. Fine strings of bubbles climb between her fingers.',
      'The hand behind the glass goes still.',
      'She lifts a finger.',
      'One bubble swells on the end of the hose.',
      'It comes away. Another. The wedding band knocks twice against the glass.',
    ].join('\n\n'),
  },
  {
    genre: 'Farce', title: 'The Party Rate', premise: 'A union rep tries to get a birthday clown paid for a wake.',
    pressure: 'A form requires the guest of honour to sign.', turn: 'He gets a signature on an old cast.',
    heading: 'INT. FUNCTION ROOM - DAY',
    scene: [
      'A man in enormous blue shoes waits with a pen. Vic checks the form against a row of names on a plaster arm cast.',
      'VIC\nWhere did he sign it?',
      'BLUE\nHe drew the little thing.',
      'Vic rotates the cast on the table.',
      'VIC\nThat’s a terrier.',
      'BLUE\nNever said he couldn’t draw.',
      'VIC\nI need a name. Even a first name.',
      'BLUE\nHe put his initials on the tag.',
      'Vic bends over the drawing.',
      'VIC\n(on the dog)\nHere?',
      'BLUE\nThe other end.',
      'The widow comes over. Blue starts to stand. She steadies him by one ear.',
      'VIC\nCan I take this with me?',
      'BLUE\nIt’ll be a few weeks.',
      'He lifts the cast. There’s a whole arm in it.',
      'Vic lays the form over the terrier. Takes a rubbing.',
    ].join('\n\n'),
    before: 'He drew the little thing.', after: 'He drew that for me.',
  },
  {
    genre: 'Legal drama', title: 'On the Record', premise: 'An interpreter puts her job at risk to correct an earlier answer.',
    pressure: 'Counsel wants a clean transcript.', turn: 'The interpreter asks to be sworn in.',
    heading: 'INT. DEPOSITION ROOM - NIGHT',
    scene: [
      'Tess has the bottle of water halfway to her mouth.',
      'TESS\nHang on.',
      'RYE\nWe’re off.',
      'TESS\nI heard you.',
      'She puts the water down in the wet ring it made.',
      'TESS\nHe said a truck.',
      'RYE\nThe truck.',
      'TESS\nI said the truck. He said a truck.',
      'Rye shuts his pad.',
      'RYE\nWe can get him back Tuesday.',
      'TESS\nHe’s downstairs.',
      'RYE\nIt took us a day and a half to get through three pages. I have a train in eleven minutes.',
      'Tess takes the spare chair and puts it beside the witness chair.',
      'RYE\nWhose is that?',
      'TESS\nMine.',
      'She raises her right hand.',
    ].join('\n\n'),
    before: 'We’re off.', after: 'I turned it off.',
  },
];

type RequestBody = {
  instructions: string; store: boolean; stream: boolean; model: string;
  input: { role: string; content: string }[];
  text?: { format: { type: string; name: string; strict: boolean; schema: unknown } };
};

function stream(text: string, model: string) {
  const events = [
    { type: 'response.output_text.delta', delta: text.slice(0, 27) },
    { type: 'response.output_text.delta', delta: text.slice(27) },
    { type: 'response.completed', response: {
      model, status: 'completed',
      output: [{ type: 'message', content: [{ type: 'output_text', text }] }],
      usage: { input_tokens: 1200, output_tokens: 350 },
    } },
  ];
  return new Response(events.map((e) => 'data: ' + JSON.stringify(e) + '\n\n').join(''), { headers: { 'Content-Type': 'text/event-stream' } });
}

describe('screenplay requests at the OpenAI transport boundary', () => {
  it('separates a chosen progression from the first audience read and retries an ungrounded action', async () => {
    vi.stubEnv('OPENAI_API_KEY', 'local-test-placeholder');
    vi.stubEnv('QUILLGON_OFFLINE', '0');
    vi.stubEnv('OPENAI_BASE_URL', 'https://api.openai.com/v1');
    const premiere = 'An estranged pair perform a silent duet.';
    const unused = 'An umbrella rolls down the aisle.';
    const chosen = 'The orchestra leaves one by one.';
    const show = 'Jo unplugs the amplifier.';
    const consequence = 'Sam slides the stool across.';
    const first = 'Jo opens the case.';
    const requests: RequestBody[] = [];
    let developments = 0;
    vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
      const r = JSON.parse(String(init.body)) as RequestBody;
      requests.push(r);
      const name = r.text!.format.name;
      const send = (o: unknown) => stream(JSON.stringify(o), r.model);
      if (name === 'planner_film-outline') return send({
        alternatives: [unused, chosen].map((choice) => ({ choice, consequence: 'The hall empties.', return: 'Two empty chairs.' })),
        select: 'second', callbacks: [],
        cast: ['jo', 'sam'].map((id) => ({
          id, name: id.toUpperCase(), role: 'Musician', want: 'A solo', private_stake: 'Reputation', voice: 'Silent', sample: 'Taps.'
        })),
        sequences: ['compact', 'expansive'].map((span) => ({ span, scene_count: 2, title: 'Concert', pressure: first, turn: consequence })),
      });
      if (name === 'planner_film-sequence') {
        const start = r.input[0].content.includes('sequence 1 (');
        return send({ scenes: (start ? [first, 'Jo plugs in.'] : [consequence, 'The lights fade.']).map((turn) => ({
          title: 'The stage', heading: 'INT. HALL - NIGHT', cast: ['jo', 'sam'], heard_only: [], pressure: 'Both reach for the pedal.',
          unsaid: 'A private debt.', turn, size: 'standard', callbacks: [],
        })) });
      }
      if (name === 'reader_film-challenge') return send({
        brief_quote: premiere, risks: [{ kind: 'motive', setup: 's001', decision: 's002', quote: first, question: 'Why does Sam move?' }], pace: [],
      });
      if (name === 'planner_film-development') return send({
        facts: [], revisions: [{ id: 's002', pressure: 'They face away.', turn: show, unsaid: '', reason: 'Make room.' }],
        resolutions: [{ id: 'q1', show: ++developments === 1 ? 'Jo plugs in.' : show, consequence, show_by: 'jo', consequence_by: 'sam' }],
      });
      throw new Error('Unexpected job ' + name);
    });
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'film-plan-'));
    const store = await initProject(dir, {
      title: 'No Encore', genre: 'Silent drama', kind: 'screenplay', premise: premiere,
      screenplay: { pages: 18, character_led: true },
    });
    try {
      const calls: UsageRecord[] = [];
      const film = new Engine(store, createSuite(store, { onUsage: (r) => calls.push(r) })).screenplay;
      await film.plan();
      expect(calls.map((c) => c.agent)).toEqual(['planner.film-outline', 'planner.film-sequence',
        'planner.film-sequence', 'reader.film-challenge', 'planner.film-development']);
      expect(calls.at(-1)?.attempts).toBe(2);
      expect(JSON.stringify(requests)).not.toContain(unused);
      expect(JSON.stringify(requests[1].input)).toContain(chosen);
      expect(JSON.stringify(requests[3].input)).not.toContain(chosen);
      expect(JSON.stringify(requests[3].input)).not.toContain('A private debt.');
      expect(JSON.stringify(requests[4].input)).toContain(chosen);
      expect(requests.at(-1)?.input.at(-1)?.content).toContain('q1 matches 0 final cards');
      expect(film.summary().story[0]).toMatchObject({ setup: { scene: 's002', task: show }, decision: { scene: 's003', task: consequence } });
    } finally {
      store.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  const variants = examples.flatMap((e) => [false, true].map((characterLed) => ({ ...e, characterLed })));
  it.each(variants)('carries $genre through the model workflow (character-led $characterLed)', async (example) => {
    vi.stubEnv('OPENAI_API_KEY', 'local-test-placeholder');
    vi.stubEnv('QUILLGON_OFFLINE', '0');
    // Intercept the official endpoint to exercise its structured-output dialect.
    // There is no network transport and the API key is a literal dummy.
    vi.stubEnv('OPENAI_BASE_URL', 'https://api.openai.com/v1');
    const requests: RequestBody[] = [];
    const fullName = example.genre === 'Farce' && example.characterLed;
    const ids = fullName ? ['vic', 'blue'] : ['a', 'b'];
    const blue = fullName ? 'Blue Walsh' : 'BLUE';
    const cast = ids.map((id, i) => ({
      id, name: example.genre === 'Farce' ? ['VIC', blue][i] : example.genre === 'Legal drama' ? ['TESS', 'RYE'][i] : ['DIVER', 'DRIVER'][i],
      role: 'Principal', want: example.pressure, private_stake: 'Work', voice: 'Understates', sample: 'Just about.',
    }));
    const outline: FilmOutline = { cast, sequences: [{ title: 'One chance', pressure: example.pressure, turn: example.turn, scene_count: 1 }] };
    const sequence: FilmSequence = { scenes: [{ heading: example.heading, title: 'Hold on', pressure: example.pressure,
      turn: example.turn, cast: ids, heard_only: [], size: 'standard', unsaid: 'People can be wrong.' }] };
    const [cause, effect] = example.genre === 'Silent suspense'
      ? ['She pushes the hose through a missing bolt hole.', 'One bubble swells on the end of the hose.']
      : example.genre === 'Farce' ? ['He put his initials on the tag.', 'Takes a rubbing.']
        : ['I said the truck.', 'She raises her right hand.'];
    const original = example.heading + '\n\n' + example.scene;
    const expected = example.before ? original.replace(example.before, example.after!) : original;
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      expect(String(url)).toBe('https://api.openai.com/v1/responses');
      const r = JSON.parse(String(init.body)) as RequestBody;
      requests.push(r);
      const name = r.text?.format.name;
      let result: unknown;
      if (!r.text) return stream(original, r.model);
      if (name === 'planner_film-outline') result = outline;
      else if (name === 'planner_film-sequence') result = sequence;
      else if (name === 'reader_film-challenge') result = { brief_quote: example.premise, risks: [{ kind: 'motive', setup: 's001', decision: 's001',
        quote: example.turn, question: 'What makes the last action possible?' }], pace: [] };
      else if (name === 'planner_film-development') result = { facts: [], revisions: [],
        resolutions: [{ id: 'q1', show_by: example.genre === 'Farce' ? ids[1] : undefined, show: 'Make the attempt visible.', consequence: 'Let the listener act.' }] };
      else if (name === 'reader_film-evidence') {
        const select = (text: string) => [...filmEvidenceScript(original).excerpts].find(([, v]) => v.quote.includes(text))?.[0];
        result = {
          'q1-setup': { result: 'shown', line: select(cause), event: 'The attempt.' },
          'q1-decision': { result: 'shown', line: select(effect), event: 'The result.' },
        };
      }
      else if (name === 'reader_film-dialogue') result = { continuity: example.turn, conflicts: [], assessment: { 'q1-setup': 'shown', 'q1-decision': 'shown' },
        ...(example.characterLed ? { keep: effect } : {}),
        edits: example.before ? [{ quote: example.before, replacement: example.after, reason: 'Make it personal.' }] : [] };
      else if (name === 'judge_pairwise') result = { winner: r.input[0].content.split('## B\n')[0].includes(example.after!) ? 'a' : 'b', reason: 'The second tactic.' };
      else if (name === 'reviser_film-rehearsal') result = { changes: [] };
      else if (name === 'reader_film-coverage') result = { strongest: example.turn, arc: 'A decision', ending: 'Specific', priorities: [] };
      else throw new Error('Unexpected request for ' + name);
      return stream(JSON.stringify(result), r.model);
    });
    const store = await initProject(fs.mkdtempSync(path.join(os.tmpdir(), 'film-api-')), {
      title: example.title, genre: example.genre, kind: 'screenplay', premise: example.premise,
      screenplay: { pages: 1, two_takes: true, character_led: example.characterLed || undefined },
    });
    const calls: UsageRecord[] = [];
    const engine = new Engine(store, createSuite(store, { onUsage: (r) => calls.push(r) }));
    try {
      const partial: string[] = [];
      await engine.screenplay.writeAll(undefined, (_id, text) => { if (text) partial.push(text); });
      const takes = requests.filter((r) => !r.text);
      expect(takes).toHaveLength(2);
      for (const take of takes) {
        expect(take.input[0].content).toContain('48 typeset lines');
        expect(take.input[0].content).toContain('Make the attempt visible.');
        expect(take.input[0].content).toContain('A dialogue line wraps at 35 characters');
      }
      expect(takes[1].input[0].content).not.toContain(example.scene);
      if (example.before) {
        const proposal = await engine.screenplay.revision('s001', 'Leave room for an answer.', true);
        expect(proposal.body).toBe(expected);
        expect(requests.at(-1)!.input[0].content).toContain('Leave room for an answer.');
      }
      await engine.screenplay.read();
      expect(partial[0]).toEqual(original.slice(0, 27));
      expect(partial.at(-1)).toEqual(original);
      expect(requests.every((r) => r.stream && r.store === false)).toBe(true);
      const challenge = requests.find((r) => r.text?.format.name === 'reader_film-challenge')!.input[0].content;
      expect(challenge).toContain(example.pressure);
      expect(challenge).toContain(example.turn);
      expect(challenge).not.toContain('People can be wrong.');
      expect(challenge).not.toContain('private_stake');
      expect(challenge).not.toContain('sample');
      const development = requests.find((r) => r.text?.format.name === 'planner_film-development')!.input[0].content;
      expect(development).toContain('"brief_quote":' + JSON.stringify(example.premise));
      for (const r of requests.filter((r) => !r.text || ['planner_film-sequence', 'planner_film-development'].includes(r.text.format.name)))
        expect(r.input[0].content).not.toContain('Just about.');
      const evidence = requests.filter((r) => r.text?.format.name === 'reader_film-evidence');
      expect(evidence).toHaveLength(1);
      const shape = (name: string) => requests.find((r) => r.text?.format.name === name)?.text?.format.schema;
      expect(shape('planner_film-outline')).toMatchObject({ properties: { sequences: { minItems: 1, maxItems: 1 } } });
      expect(shape('planner_film-sequence')).toMatchObject({ properties: { scenes: { minItems: 1, maxItems: 1,
        items: { properties: { heard_only: { type: 'array' } } },
      } } });
      expect(shape('reader_film-challenge')).toMatchObject({ properties: { brief_quote: { type: 'string' }, risks: { minItems: 1, maxItems: 1 }, pace: { maxItems: 0 } } });
      expect(shape('planner_film-development')).toMatchObject({ properties: { facts: { maxItems: 0 }, resolutions: {
        minItems: 1, maxItems: 1, items: { properties: { id: { enum: ['q1'] }, show_by: { anyOf: [{ enum: ids }, { type: 'null' }] } } },
      } } });
      expect(shape('reader_film-evidence')).toMatchObject({ properties: {
        'q1-setup': { properties: { line: { minimum: 0, maximum: filmEvidenceScript(original).excerpts.size } } },
      } });
      expect(shape('reader_film-dialogue')).toMatchObject({ properties: {
        conflicts: { type: 'array' }, assessment: { required: ['q1-setup', 'q1-decision'] },
      } });
      const editor = requests.find((r) => r.text?.format.name === 'reader_film-dialogue')!.input[0].content;
      expect(takes[0].input[0].content.includes('Invent how they get there')).toBe(example.characterLed);
      expect(takes.every((r) => !r.input[0].content.includes('openStaging'))).toBe(true);
      expect(requests[0].input[0].content.includes('two different people')).toBe(example.characterLed);
      expect(editor.includes('In keep, quote')).toBe(example.characterLed);
      expect(shape('reader_film-dialogue')).toMatchObject({ properties: {
        edits: { maxItems: example.characterLed ? 3 : 4 },
        ...(example.characterLed ? { keep: { type: 'string' } } : {}),
      } });
      expect(engine.screenplay.notes('s001')?.keep).toBe(example.characterLed ? effect : undefined);
      expect(editor).toContain('Make the attempt visible.');
      const question = 'What makes the last action possible?';
      expect(editor).toContain(question);
      expect(takes[0].input[0].content).toContain(question);
      expect(evidence[0].input[0].content).not.toContain(question);
      expect(editor).not.toContain('"result":"shown"');
      if (example.genre === 'Farce') {
        const lines = [...filmEvidenceScript(original).excerpts].filter(([, v]) => v.speaker === 'BLUE').map(([n]) => n);
        expect(evidence[0].input[0].content).toContain('"performer":"' + blue + '","speech":' + JSON.stringify(lines));
        for (const text of [editor, evidence[0].input[0].content, ...takes.map((t) => t.input[0].content)])
          expect(text.includes('"shortCue":"BLUE"')).toBe(fullName);
      }
      expect(evidence[0].instructions).not.toContain(example.premise);
      expect(evidence[0].input[0].content).toContain(filmEvidenceScript(original).script);
      expect(evidence[0].input[0].content).not.toContain('People can be wrong.');
      expect(evidence[0].input[0].content).not.toContain('What makes the last action possible?');
      expect(requests.filter((r) => !evidence.includes(r)).every((r) => r.instructions.includes(example.genre) && r.instructions.includes(example.premise))).toBe(true);
      for (const other of examples.filter((e) => e.title !== example.title)) {
        expect(requests.some((r) => r.instructions.includes(other.premise) ||
          r.input.some((message) => message.content.includes(other.premise)))).toBe(false);
      }
      expect(requests.filter((r) => r.text).every((r) => r.text!.format.strict)).toBe(true);
      expect(requests.filter((r) => r.text?.format.name === 'judge_pairwise')).toHaveLength(example.before ? 2 : 0);
      expect(requests.at(-1)!.input[0].content).toContain(expected);
      expect(calls).toHaveLength(requests.length);
      expect(store.scene('s001').prose?.body).toBe(expected);
      const film = engine.screenplay.summary();
      expect(film.pages).toBe(1);
      expect(film.story).toMatchObject([{ setup: { status: 'seen', quote: cause }, decision: { status: 'seen', quote: effect } }]);
      expect(film.rows).toBeGreaterThanOrEqual(31);
      expect(film.checks.notes.filter((n) => n.kind === 'format')).toEqual([]);
      expect(film.checks.voices).toHaveLength(example.before ? 2 : 0);
      if (example.characterLed) {
        const revised = await engine.screenplay.revision('s001', 'Respect the scene card exactly.');
        expect(revised.body).toBe(original);
        expect(requests.at(-1)!.input[0].content).not.toContain('Invent how they get there');
        const custom = 'Honour my exact blocking and use the back door.';
        fs.mkdirSync(path.join(store.dir, 'prompts'), { recursive: true });
        fs.writeFileSync(path.join(store.dir, 'prompts', 'writer.md'), custom);
        await createSuite(store).filmWrite({
          id: 's001', heading: example.heading, position: 'Opening', cast: [], rows: 48, openStaging: true,
          pressure: example.pressure, unsaid: '', turn: example.turn, story: [], previous: '', next: '',
        });
        expect(requests.at(-1)!.instructions).toContain(custom);
        expect(requests.at(-1)!.input[0].content).not.toContain('Invent how they get there');
      }
    } finally { store.close(); }
  });
});
