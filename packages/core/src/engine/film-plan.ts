import { FilmOutline, FilmSequence, sequenceContract, challengeContract, developmentContract, type FilmChallenge, type FilmAgents, type FilmDevelopment } from '../agents/screenplay.js';
import { SceneCard, ScreenplaySettings, type Book, type Chapter } from '../schemas/index.js';
import { cueName, isSlugLine, scriptBlocks } from '../screenplay.js';
import type { GraphStore } from '../store.js';
import { hashValue, slugify } from '../util.js';
import { markGenerated, registerStructure, voiceOf } from './adaptive-state.js';
import { Proposals } from './pipeline.js';
import { filmModelVersion } from './film-resume.js';
import { plannedDirection } from './film-memory.js';
import type { Progress } from './style-passes.js';

export function filmSettings(book: Book) {
  if (book.kind !== 'screenplay') throw new Error('Open a screenplay first.');
  return ScreenplaySettings.parse(book.screenplay ?? {});
}

/** Sequences are working units for the plan. Only scene headings print. */
export function filmScale(pages: number) {
  const sequences = Math.max(1, Math.round(pages / 12));
  const scenes = Math.max(sequences, Math.round(pages * 0.76));
  return { sequences, scenes };
}

/** A change of pace need not add cuts. Split the exact total at cumulative
 * boundaries so rounding never steals a page from the end. The planner
 * labels relative emphasis. Only the typesetter decides what fits. */
export function sequencePages(pages: number, sequences: FilmOutline['sequences']) {
  const spans = sequences.map((s) => s.span === 'compact' ? 4 : s.span === 'expansive' ? 6 : 5);
  const sum = spans.reduce((a, b) => a + b, 0);
  let used = 0;
  return spans.map((span) => {
    const start = Math.round(pages * used / sum);
    used += span;
    return Math.round(pages * used / sum) - start;
  });
}

const size = { glimpse: 0.32, brief: 0.7, standard: 1.25, extended: 2.3 };
const sceneId = (n: number) => 's' + String(n).padStart(3, '0');
// Only generated working titles are cleaned. Actual pages come from layout.
const titleOf = (s: string) => s
  .replace(/^\d+[.)]\s+/, '')
  .replace(/^pages?\s+\d+(?:\s*[-–—]\s*\d+)?\s*[:–—-]\s*/i, '')
  .replace(/\s*\(\d+\s*pages?\)$/i, '')
  .replace(/\s*[-–—]\s*pages?\s+\d+(?:\s*[-–—]\s*\d+)?$/i, '').trim() || s;
/** A heading can have several hyphenated sublocations before the time.
 * Forced Fountain headings may have neither a location prefix nor a time. */
export function sceneSetting(heading: string) {
  const parts = heading.trim().replace(/^\./, '').replace(/^(?:INT\.?\/EXT|EXT\.?\/INT|I\/E|INT|EXT|EST)\.?\s+/i, '').split(/\s[-–—]\s/);
  const time = parts.length > 1 ? parts.pop()! : '';
  return { location: slugify(parts.join(' ')), time };
}

function empty(store: GraphStore) {
  filmSettings(store.book);
  if (store.project.scenes.size || store.project.characters.size || store.project.structure.acts.length)
    throw new Error('Planning and import start with an empty screenplay. Your current work is unchanged.');
}

export async function planFilm(store: GraphStore, agents: FilmAgents, progress: Progress) {
  empty(store);
  const { pages, story_check, continuity, character_led } = filmSettings(store.book);
  if (!store.project.intent.premise.trim()) throw new Error('Describe the film before planning it.');
  const { sequences, scenes } = filmScale(pages);
  const direction = voiceOf(store);
  const key = () => {
    const current = filmSettings(store.book);
    return hashValue(['film-plan-11', filmModelVersion(store), store.project.intent, store.book.title, store.book.genre, current.pages, current.story_check, current.continuity, ...(direction ? [direction] : [])]);
  };
  const signature = key();
  const cache = new Proposals(store.dir);
  const saved = cache.get<{ signature: string; outline: FilmOutline; plans: (FilmSequence | null)[]; challenge?: FilmChallenge; development?: FilmDevelopment }>('film');
  progress('film-outline', 'Developing the cast and the turning points', { safe: true, done: 0, total: sequences });
  const outline = FilmOutline.parse(saved?.signature === signature ? saved.outline :
    await agents.filmOutline({ pages, sequences, genre: store.book.genre, ...(direction ? { direction } : {}) }));
  if (outline.sequences.length !== sequences) throw new Error('The treatment has the wrong sequence count.');
  const spans = character_led && outline.sequences.some((s) => s.span)
    ? sequencePages(pages, outline.sequences) : undefined;
  const plans: (FilmSequence | null)[] = saved?.signature === signature ? saved.plans : Array(sequences).fill(null);
  let challenge = saved?.signature === signature ? saved.challenge : undefined;
  let development = saved?.signature === signature ? saved.development : undefined;
  const save = () => cache.set('film', { signature, outline, plans, challenge, development });
  save();
  // Finish in-flight calls before reporting an error or a stop. Another job may then
  // start without any old promises writing into its cache.
  for (let start = 0; start < sequences; start += 3) {
    const indices = outline.sequences.map((_, i) => i).slice(start, start + 3).filter((i) => !plans[i]);
    progress('film-plan', 'Planning scenes and checking handoffs', { safe: true, done: plans.filter(Boolean).length, total: sequences });
    const results = await Promise.allSettled(indices.map(async (index) => {
      const share = (total: number) => Math.round((index + 1) * total / sequences) - Math.round(index * total / sequences);
      const allotted = spans?.[index] ?? share(pages);
      // Give each sequence a pace of its own. Keep a continuous scene within
      // the writer's six-page budget and preserve room for each heading.
      const suggested = outline.sequences[index].scene_count ?? share(scenes);
      const count = Math.max(Math.ceil(allotted / 6), Math.min(18, allotted * 3, suggested));
      const input = { outline, index, pages: allotted, count };
      plans[index] = sequenceContract(input).schema.parse(await agents.filmSequence(input));
      save();
    }));
    const failed = results.find((r) => r.status === 'rejected');
    if (failed?.status === 'rejected') throw failed.reason;
  }
  const assembled = {
    outline, continuity,
    scenes: plans.flatMap((p) => FilmSequence.parse(p).scenes).map((s, i) => ({ ...s, id: sceneId(i + 1) })),
  };
  if (story_check) {
    progress('film-challenge', 'Testing the plan from the audience’s point of view', { safe: true, done: sequences, total: sequences });
    const input = { ...assembled, pages, premise: store.project.intent.premise };
    challenge = challengeContract(input).parse(challenge ?? await agents.filmChallenge(input));
    save();
  }
  const risks = challenge?.risks.map((q, i) => ({ ...q, id: 'q' + (i + 1) })) ?? [];
  if (sequences > 1 || risks.length) {
    progress('film-plan', 'Reading across the cuts for story and continuity', { safe: true, done: sequences, total: sequences });
    const input = { ...assembled, brief_quote: challenge?.brief_quote, risks, pace: challenge?.pace };
    development = developmentContract(input, false, character_led).parse(development ?? await agents.filmDevelop(input));
    save();
  }
  const assigned = risks.map((q) => ({ ...q, ...development?.placements?.find((p) => p.id === q.id) }));
  progress('film-plan', 'Saving the scene plan', { safe: true, done: sequences, total: sequences });
  empty(store);
  if (key() !== signature) throw new Error('The brief changed during planning. Run the plan again.');
  const cards: SceneCard[] = [];
  const chapters = outline.sequences.map((seq, n) => {
    const ids = FilmSequence.parse(plans[n]).scenes.map((s) => {
      const id = sceneId(cards.length + 1);
      const revision = development?.revisions.find((r) => r.id === id);
      const callbacks = (s.callbacks ?? []).map((id) => {
        const link = outline.callbacks!.find((c) => c.id === id)!;
        const kind = link.plant_in === n + 1 ? 'setup' as const : 'payoff' as const;
        return { id, kind, beat: link[kind] };
      });
      // Keep each link in one place. The setup writer sees only the part they must play.
      const story = assigned.filter((q) => q.decision === id).map(({ id, kind, setup, question }) => {
        const resolution = development!.resolutions!.find((r) => r.id === id)!;
        return { ...resolution, kind, setup, question };
      });
      const move = challenge?.pace.find((p) => p.from === id);
      const heading = s.heading.trim().toUpperCase();
      cards.push(SceneCard.parse({
        id, title: titleOf(s.title), characters: [...new Set(s.cast)], pov: s.cast[0], ...sceneSetting(heading),
        film: {
          heading, weight: size[s.size], ...(s.heard_only?.length ? { heard_only: s.heard_only } : {}),
          ...(callbacks.length ? { callbacks } : {}), ...(story.length ? { story } : {}),
          ...(move ? { pace: { to: move.to, cut: move.cut, develop: move.develop } } : {}),
        },
        purpose: revision?.pressure ?? s.pressure, outcome: revision?.turn ?? s.turn, unsaid: revision?.unsaid ?? s.unsaid,
      }));
      return id;
    });
    // A development edit may supersede the treatment (especially a handoff).
    // Never feed the writer two incompatible versions of the same reveal.
    const revised = development?.revisions.some((r) => ids.includes(r.id));
    const summary = revised ? [cards.at(-ids.length)!.purpose, cards.at(-1)!.outcome] : [seq.pressure, seq.turn, seq.handoff];
    return { id: 'seq-' + (n + 1), title: titleOf(seq.title), summary: summary.filter(Boolean).join(' '),
      scenes: ids, planned_scenes: ids.length, ...(spans ? { film_pages: spans[n] } : {}) };
  });
  // Parse and check the entire plan before changing the manuscript.
  for (const c of outline.cast) store.saveCharacter({
    bio: { id: c.id, name: c.name, role: c.role, want: c.want, need: c.private_stake },
    voice: { speech_patterns: [c.voice], sample_lines: [c.sample] },
  });
  for (const card of cards) store.saveCard(card);
  saveSequences(store, chapters);
  registerStructure(store);
  markGenerated(store, cards.map((c) => c.id), assigned.map((q, i) => ({
    scenes: [...new Set([q.setup, q.decision])], issue: q.question, urgent: i === 0,
  })));
  store.saveIntent({ ...store.project.intent, approved: true });
  const settings = filmSettings(store.book);
  if (challenge) store.writeReport('film-challenge.json', JSON.stringify({ ...challenge, risks }, null, 2) + '\n');
  // The cast card lets a person audition a voice. The draft should not
  // simply recite this audition in place of reacting to its scene partner.
  const plannedSamples = Object.fromEntries(outline.cast.map((c) => [c.id, hashValue(c.sample)]));
  const plannedFacts = !!development?.facts.length && !settings.continuity;
  const plannedDirections = settings.character_led ? Object.fromEntries(cards.map((c) => [c.id, plannedDirection(c)])) : undefined;
  store.writeReport('film-development.json', JSON.stringify({
    ...development, throughline: outline.throughline, plannedFacts, plannedSamples, plannedDirections,
  }, null, 2) + '\n');
  if (plannedFacts && development) settings.continuity = development.facts.join('\n');
  store.updateBook({ stage: 'prose', screenplay: settings });
  await store.commit('Plan the film and cast');
  cache.delete('film');
  return { scenes: cards.length, sequences };
}

function saveSequences(store: GraphStore, chapters: Chapter[]) {
  const n = chapters.length;
  const a = Math.max(1, Math.round(n / 4));
  const groups = n < 3 ? [chapters] : [chapters.slice(0, a), chapters.slice(a, n - a), chapters.slice(n - a)];
  store.saveStructure({ acts: groups.map((group, i) => ({ id: 'act-' + (i + 1), title: 'Act ' + (i + 1), chapters: group })) });
}

/** Import Quillgon's editable Fountain subset into a fresh project. Preserve speech,
 * action and spelling, even when an unfamiliar cue needs later correction. */
export async function importFountain(store: GraphStore, source: string) {
  empty(store);
  const text = source.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trim();
  const front = text.match(/^Title:[^\n]*(?:\n(?:Author|Authors|Credit|Draft date|Contact|Source):[^\n]*)*\n\n+/i)?.[0] ?? '';
  const author = front.match(/^Authors?:[ \t]*(.+)$/im)?.[1]?.trim();
  const chunks = text.slice(front.length).split(/\n[ \t]*\n+/);
  const bodies: string[] = [];
  let intro = '';
  for (const block of chunks) {
    if (isSlugLine(block.split('\n')[0])) {
      if (intro.trim() && !/^FADE IN:$/i.test(intro.trim()))
        throw new Error('The import needs a simple title page followed by the first heading. Remove any preface.');
      bodies.push(intro + block);
      intro = '';
    } else if (bodies.length) bodies[bodies.length - 1] += '\n\n' + block;
    else intro += block + '\n\n';
  }
  if (!bodies.length) throw new Error('No scene headings found. Start each scene with INT. or EXT. and leave blank lines between elements.');
  const byName = new Map<string, string>();
  const ids = new Set<string>();
  function castId(name: string) {
    if (!byName.has(name)) {
      const stem = slugify(name);
      let id = stem;
      for (let n = 2; ids.has(id); n++) id = stem + '-' + n;
      byName.set(name, id);
      ids.add(id);
    }
    return byName.get(name)!;
  }
  const cards = bodies.map((body, i) => {
    const blocks = scriptBlocks(body);
    const elements = blocks.flatMap((b) => b.elements);
    const slug = blocks.find((b) => b.elements[0].kind === 'heading')!;
    // The dot is syntax. Preserve it for later revisions, omit it in the outline.
    const title = slug.elements[0].text;
    const heading = body.split('\n')[slug.line - 1].trim().startsWith('.') ? '.' + title : title;
    const characters = [...new Set(elements.filter((e) => e.kind === 'character').map((e) => castId(cueName(e.text) || 'VOICE')))];
    if (!characters.length) characters.push(castId('ACTION'));
    return SceneCard.parse({ id: sceneId(i + 1), title, pov: characters[0], characters,
      ...sceneSetting(heading), film: { heading, weight: 1 } });
  });
  for (const [name, id] of byName) store.saveCharacter({ bio: { id, name } });
  const chapters: Chapter[] = [];
  cards.forEach((card, i) => {
    store.saveCard(card);
    store.saveProse(card.id, bodies[i], 'author');
    store.markInSync(card.id);
    if (i % 10 === 0) chapters.push({ id: 'seq-' + (chapters.length + 1), title: 'Scenes ' + (i + 1) + '–' + Math.min(i + 10, cards.length), summary: '', planned_scenes: 0, scenes: [] });
    chapters.at(-1)!.scenes.push(card.id);
  });
  saveSequences(store, chapters);
  const settings = filmSettings(store.book);
  store.updateBook({ stage: 'complete', screenplay: { ...settings, author: settings.author || author?.slice(0, 120) || '' } });
  await store.commit('Import Fountain screenplay');
  return { scenes: cards.length };
}
