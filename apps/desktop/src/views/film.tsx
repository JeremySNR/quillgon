import { useRef, useState } from 'react';
import { ArrowDown, ArrowRight, ArrowUp, Check, ChevronRight, Clapperboard, FileText, FolderOpen, Lock, Plus, ScrollText, Users } from 'lucide-react';
import { Badge, Button, Empty, Field, ListEditor, Working } from '../components/ui';
import { usePrompt } from '../components/confirm';
import { useDraft } from '../hooks/use-draft';
import { useApp } from '../lib/app';
import { post, put } from '../lib/api';
import { useUnsavedChanges } from '../lib/unsaved';
import { money, plural } from '../lib/util';
import type { CharacterEntry, Snapshot } from '../lib/types';
import { FilmPages, ScriptExports } from './film-pages';
import { FilmScene } from './film-scene';
import { FilmRead } from './film-read';

export function FilmWorkspace() {
  const { project: p, route } = useApp();
  if (!p?.film) return null;
  return (
    <div className="page film" key={route.view + (route.id || '')}>
      <div className="page-inner">
        {route.view === 'outline' ? <FilmPages start={Number(route.id) || 1} />
          : route.view === 'build' ? <ScenePlan />
          : route.view === 'scene' && route.id ? (p.scenes.some((s) => s.id === route.id) ? <FilmScene key={route.id} id={route.id} /> : <ScenePlan />)
          : route.view === 'characters' ? <Cast />
          : route.view === 'reader' ? <FilmRead />
          : <FilmDesk />}
      </div>
    </div>
  );
}

function brief(p: Snapshot) {
  return {
    title: p.book.title, genre: p.book.genre,
    pages: String(p.film!.target), author: p.book.screenplay?.author ?? '',
    story: p.book.screenplay?.story_check ?? true,
    characterLed: p.book.screenplay?.character_led ?? false,
    dialogue: p.book.screenplay?.dialogue_pass ?? true,
    takes: p.book.screenplay?.two_takes ?? false,
    continuity: p.book.screenplay?.continuity ?? '',
    premise: p.intent.premise, tone: p.intent.tone, ending: p.intent.ending_type, rules: p.intent.hard_rules.join('\n'),
  };
}

function FilmDesk() {
  const { project, go, toast, fail, refresh, markSaved, jobs } = useApp();
  const p = project!;
  const film = p.film!;
  const { value: b, set, dirty, reset } = useDraft(brief(p));
  const [saving, setSaving] = useState(false);
  const valid = b.title.trim() && Number.isInteger(+b.pages) && +b.pages >= 1 && +b.pages <= 180;
  useUnsavedChanges(dirty, 'film brief');
  const save = async () => {
    setSaving(true);
    try {
      const intent = { premise: b.premise, tone: b.tone, ending_type: b.ending, hard_rules: b.rules.split('\n').map((s) => s.trim()).filter(Boolean) };
      const book = { title: b.title.trim(), genre: b.genre.trim(), screenplay: {
        pages: +b.pages, author: b.author.trim(), story_check: b.story, dialogue_pass: b.dialogue,
        character_led: b.characterLed || undefined, two_takes: b.takes, continuity: b.continuity.trim() || undefined,
      } };
      await put('/film/brief', { book, intent });
      set({ ...b, title: book.title, genre: book.genre, pages: String(+b.pages), author: book.screenplay.author, continuity: book.screenplay.continuity ?? '', rules: intent.hard_rules.join('\n') });
      await refresh();
      markSaved();
      toast({ kind: 'success', message: 'Film brief saved' });
    } catch (e) {
      fail('Could not save the brief')(e);
    } finally {
      setSaving(false);
    }
  };
  const busy = jobs.length > 0 || saving;
  const planned = p.structure.acts.length > 0;
  return (
    <>
      <div className="page-head">
        <div>
          <span className="eyebrow">SCREENPLAY {p.book.genre && ' / ' + p.book.genre.toUpperCase()}</span>
          <h1>{p.book.title}</h1>
          {p.book.screenplay?.author && <p className="sub">Written by {p.book.screenplay.author}</p>}
        </div>
        {film.pages > 0 && <Button icon={<FileText />} onClick={() => go('outline')}>View script</Button>}
      </div>
      <div className="film-desk">
        <section className="stack">
          <div className="row"><h2 className="grow">Film brief</h2>{dirty && <Badge kind="warning">Unsaved</Badge>}</div>
          <fieldset className="stack film-fields" disabled={busy}>
            <Field label="Film idea" hint="Include the central conflict and anything essential about the world, audience or cast.">
              <textarea className="input film-idea" rows={6} placeholder="Who wants what, and what stands in the way?" value={b.premise} onChange={(e) => set({ ...b, premise: e.target.value })} />
            </Field>
            <div className="grid-2">
              <Field label="Genre"><input className="input" value={b.genre} onChange={(e) => set({ ...b, genre: e.target.value })} placeholder="Any genre" /></Field>
              <Field label="Target script pages"><input className="input" type="number" min={1} max={180} value={b.pages} onChange={(e) => set({ ...b, pages: e.target.value })} /></Field>
            </div>
            <Field label="Tone and dialogue"><input className="input" value={b.tone} onChange={(e) => set({ ...b, tone: e.target.value })} placeholder="How should this sound?" /></Field>
            <details className="film-details">
              <summary>Title page, ending and constraints{planned && ' · Continuity'}</summary>
              <div className="stack">
                <div className="grid-2">
                  <Field label="Title"><input className="input" value={b.title} onChange={(e) => set({ ...b, title: e.target.value })} /></Field>
                  <Field label="Written by"><input className="input" maxLength={120} placeholder="Optional" value={b.author} onChange={(e) => set({ ...b, author: e.target.value })} /></Field>
                </div>
                <Field label="Ending"><textarea rows={2} className="input" value={b.ending} onChange={(e) => set({ ...b, ending: e.target.value })} placeholder="Leave open or describe the final change." /></Field>
                {planned && <Field label="Continuity" hint="Facts and rules the writer needs across scenes. Edit them as your film changes."><textarea rows={6} className="input" value={b.continuity} onChange={(e) => set({ ...b, continuity: e.target.value })} /></Field>}
                <Field label="Constraints" hint="One per line"><textarea rows={3} className="input" value={b.rules} onChange={(e) => set({ ...b, rules: e.target.value })} placeholder="e.g. All the action takes place on a train." /></Field>
              </div>
            </details>
            <label className="film-check"><input type="checkbox" checked={b.characterLed} onChange={(e) => set({ ...b, characterLed: e.target.checked })} />
              <span>Character-led writing<small>Bring back earlier exchanges and let each character find a way to the planned outcome. {b.dialogue && 'Protect a standout line or action during automatic edits. '}Uses the same models and writing steps.</small></span>
            </label>
            {!planned && <label className="film-check"><input type="checkbox" checked={b.story} onChange={(e) => set({ ...b, story: e.target.checked })} />
              <span>Test the story before drafting<small>Ask a separate reader to challenge decisions and spot lost promises. Let the planner fix gaps and move page time before writing. Uses extra AI calls.</small></span>
            </label>}
            <label className="film-check"><input type="checkbox" checked={b.dialogue} onChange={(e) => set({ ...b, dialogue: e.target.checked })} />
              <span>Review dialogue after each scene<small>Check voice and continuity. A second reader sees only the scene and its story checks. Try one correction for missing actions or contradictions. Compare new edits in both orders. Uses extra AI calls.</small></span>
            </label>
            <label className="film-check"><input type="checkbox" checked={b.takes} onChange={(e) => set({ ...b, takes: e.target.checked })} />
              <span>Try two takes of every scene<small>Draft a second version from scratch. Compare the takes in both orders and keep the winner that fits. Increases time and AI usage.</small></span>
            </label>
            {b.story && !b.dialogue && <p className="muted">The plan still guides the writer. Story evidence will stay unchecked until you request a read.</p>}
            {planned && <p className="muted">Changes guide future drafts. Your existing scene plan and pages stay as written.</p>}
            {dirty && <div className="row">
              <Button variant="primary" icon={<Check />} disabled={!valid} onClick={save}>Save brief</Button>
              <Button variant="ghost" onClick={reset}>Discard</Button>
              {!valid && <span className="muted">Enter a title and 1–180 pages.</span>}
            </div>}
          </fieldset>
        </section>
        <aside className="stack lg">
          <div className="film-progress stack">
            <span className="eyebrow">SCRIPT PAGES</span>
            <div className="film-figure">{film.pages} <small>/ {film.target}</small></div>
            <progress max={film.target} value={film.pages} aria-label="Script pages drafted" />
            <p>{planned ? film.written + ' of ' + p.scenes.length + ' scenes drafted' : 'Ready to plan'}{film.complete && film.delta !== 0 && ' · ' + plural(Math.abs(film.delta), 'page') + (film.delta < 0 ? ' under' : ' over')}</p>
            <p className="muted">Measured on US Letter in 12-point Courier. The title page is separate. Running time depends on performance and editing.</p>
            <FilmActions disabled={dirty || busy} />
            <Button size="sm" disabled={dirty || busy} onClick={() => go('settings', 'adaptive')}>{p.book.adaptive?.enabled ? 'Adaptive writing · On' : 'Try adaptive writing'}</Button>
            {dirty && <span className="muted">Save your brief before drafting.</span>}
            {planned && <Button icon={<ScrollText />} onClick={() => go('build')}>Open scene plan</Button>}
          </div>
          {jobs[0] && <Working job={jobs[0]} />}
          {!!film.written && <ScriptExports />}
          {!planned && <ImportScript disabled={dirty || busy} />}
        </aside>
      </div>
    </>
  );
}

function FilmActions({ disabled }: { disabled?: boolean }) {
  const { project, job, go, fail, toast, jobs, refresh } = useApp();
  const p = project!;
  const film = p.film!;
  const planned = !!p.structure.acts.length;
  const [busy, setBusy] = useState(false);
  const [review, setReview] = useState(false);
  const blocked = busy || disabled || jobs.length > 0 || (!planned && !p.intent.premise.trim());
  const begin = async (planOnly: boolean) => {
    setBusy(true);
    try {
      const reviewAndApply = !planOnly && review && p.mode !== 'offline';
      const result = await job(planOnly ? '/film/plan' : '/film/write', { reviewAndApply }, planOnly ? 'Film plan' : 'Screenplay');
      await refresh();
      toast({ kind: 'success', message: planOnly ? 'Scene plan ready' : plural(result.pages, 'script page') + ' drafted',
        detail: planOnly ? plural(result.scenes, 'scene') : reviewAndApply
          ? plural(result.revised, 'scene') + ' revised. Open Table read to see the latest notes.'
          : 'Target of ' + result.target + ' pages, excluding the title.' });
    } finally {
      setBusy(false);
    }
  };
  if (film.complete) return <Button variant="primary" icon={<ArrowRight />} onClick={() => go('reader')}>Review the draft</Button>;
  if (planned && !p.scenes.length) return null;
  return (
    <div className="stack">
      {!planned && <Button icon={<ScrollText />} onClick={() => begin(true).catch(fail('Planning stopped'))} disabled={blocked}>Plan film</Button>}
      {p.mode !== 'offline' && (
        <label className="film-check">
          <input type="checkbox" checked={review} disabled={busy || disabled || !!jobs.length} onChange={(e) => setReview(e.target.checked)} />
          <span>Finish with a table read and revisions<small>Apply winning changes to any unlocked scene, including earlier pages, then read again if needed. Extra AI calls are outside the draft estimate. Earlier versions stay in History.</small></span>
        </label>
      )}
      <Button icon={<Clapperboard />} variant="primary" onClick={() => begin(false).catch(fail('Drafting stopped'))} disabled={blocked}>
        {planned ? film.written ? 'Write remaining scenes' : 'Write screenplay' : 'Plan and write'}
      </Button>
      {!planned && !p.intent.premise.trim() && <p className="muted">Add a film idea to start planning.</p>}
      <p className="muted">{p.mode === 'offline' ? 'Practice mode creates placeholder scenes. No AI calls.' : 'Estimated cost to finish drafting ' + money(p.estimate.total_usd) + (p.estimate.adaptive_remaining_usd === undefined ? '' : ' plus up to ' + money(p.estimate.adaptive_remaining_usd) + ' for adaptive writing') + '. Actual usage varies.'}</p>
    </div>
  );
}

function ImportScript({ disabled }: { disabled: boolean }) {
  const { refresh, fail, go, toast } = useApp();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const open = async (file: File) => {
    setBusy(true);
    try {
      const result = await post('/film/import', { text: await file.text() });
      await refresh();
      toast({ kind: 'success', message: 'Imported ' + plural(result.scenes, 'scene') });
      go('outline');
    } finally {
      if (input.current) input.current.value = '';
      setBusy(false);
    }
  };
  return (
    <section className="stack">
      <h3>Already have pages?</h3>
      <p className="muted">Bring in a plain Fountain script with a blank line between elements. The project title stays on the cover.</p>
      <input type="file" ref={input} hidden aria-label="Fountain script" accept=".fountain,.txt" onChange={(e) => {
        const file = e.target.files?.[0];
        if (file) open(file).catch(fail('Could not import this script'));
      }} />
      <Button disabled={disabled || busy} icon={<FolderOpen />} onClick={() => input.current?.click()}>Import Fountain</Button>
    </section>
  );
}

function StoryChecks() {
  const { project, jobs, go, job, refresh, fail } = useApp();
  const p = project!;
  const story = p.film!.story;
  const order = p.structure.acts.flatMap((a) => a.chapters.flatMap((c) => c.scenes));
  const scene = (id: string) => order.includes(id) ? 'Scene ' + (order.indexOf(id) + 1) : 'Missing scene';
  const pace = p.book.screenplay?.story_check === false ? [] : p.scenes.flatMap(({ card }) => card.film?.pace ? [{ from: card.id, ...card.film.pace }] : []);
  if (!story.length && !pace.length) return null;
  const labels = { seen: 'On the page', planned: 'Planned', ambiguous: 'Open to interpretation', unchecked: 'Not read', missing: 'Not found', stale: 'Changed' };
  const beats = story.flatMap((q) => [q.setup, q.decision, ...(q.bridge ? [q.bridge] : [])]);
  const verify = async (id: string) => {
    await job('/film/' + id + '/verify', {}, 'Check story evidence');
    await refresh();
  };
  return <details className="film-details film-sequence film-story">
    <summary>Story checks · {beats.filter((b) => b.status === 'seen').length} of {beats.length} actions located
      {story.some((q) => q.warning) && ' · Check the plan'}</summary>
    <p className="muted">A reader picks the evidence. Quillgon checks that the quote is on the page and the cause comes first. You can recheck a scene with one AI read. This leaves the script untouched.</p>
    {story.map((q) => <section key={q.id} className="film-list">
      <div className="row"><strong>{q.question}</strong><Badge>{q.kind}</Badge>{q.warning && <Badge kind="warning">{q.warning}</Badge>}</div>
      {[q.setup, q.bridge, q.decision].map((b, i) => b && <div key={i} className="film-evidence">
        <div className="film-passage">
          <button className="film-note" disabled={!order.includes(b.scene)} onClick={() => go('scene', b.scene)}>
            <span className="eyebrow">{['Cause', 'Local cause', 'Consequence'][i]} · {scene(b.scene)} · {b.status === 'unchecked' && b.reason ? 'Check citation' : b.status === 'missing' && b.observed ? 'Check this passage' : labels[b.status]}{b.line && ' · Line ' + b.line}</span>
            <span>{b.performer && <strong>{b.performer} · </strong>}{b.task}{b.action_only && <small> · Action required</small>}</span>
            {(b.quote || b.observed) && <div>{b.speaker && <span className="eyebrow">{b.speaker} · </span>}<q>{b.quote || b.observed}</q></div>}
            {b.reason && <span className="muted">Reader’s view · {b.reason}</span>}
          </button>
          {b.context && <details>
            <summary>Read in context</summary>
            <pre>{b.context}</pre>
          </details>}
        </div>
        {!q.warning && b.status !== 'planned' && [q.setup, q.bridge, q.decision].findIndex((beat) => beat?.scene === b.scene) === i &&
          <Button size="sm" disabled={!!jobs.length} onClick={() => verify(b.scene).catch(fail('Could not check this scene'))}>Recheck {scene(b.scene).toLowerCase()}</Button>}
      </div>)}
    </section>)}
    {pace.length > 0 && <section className="film-list">
      <strong>Where the time goes</strong>
      {pace.map((p) => <div key={p.from}>
        <button className="film-note" onClick={() => go('scene', p.from)}><span className="eyebrow">{scene(p.from)} · Shorten</span>{p.cut}</button>
        <button className="film-note" disabled={!order.includes(p.to)} onClick={() => go('scene', p.to)}><span className="eyebrow">{scene(p.to)} · Develop</span>{p.develop}</button>
      </div>)}
    </section>}
  </details>;
}

function ScenePlan() {
  const { project, go, refresh, jobs, fail } = useApp();
  const p = project!;
  const film = p.film!;
  const [busy, setBusy] = useState(false);
  const disabled = busy || jobs.length > 0;
  const chapters = p.structure.acts.flatMap((a) => a.chapters);
  const add = async (chapter: string) => {
    setBusy(true);
    try {
      const { id } = await post('/scenes', { chapter, title: 'New scene', heading: 'INT. LOCATION - DAY' });
      await refresh();
      go('scene', id);
    } finally { setBusy(false); }
  };
  const move = async (id: string, offset: number) => {
    setBusy(true);
    try {
      const structure = structuredClone(p.structure);
      const order = structure.acts.flatMap((a) => a.chapters).flatMap((c) => c.scenes.map((scene, index) => ({ scene, index, chapter: c })));
      const n = order.findIndex((entry) => entry.scene === id);
      const source = order[n], target = order[n + offset];
      if (!source || !target) return;
      source.chapter.scenes[source.index] = target.scene;
      target.chapter.scenes[target.index] = source.scene;
      await put('/structure', { structure });
      await refresh();
    } finally { setBusy(false); }
  };
  if (!chapters.length) return jobs[0] ? <Working job={jobs[0]} /> : (
    <Empty title="Plan your film" icon={<ScrollText />} actions={<Button variant="primary" onClick={() => go('dashboard')}>Open film desk</Button>}>
      Add your idea to the film brief, then plan the cast, sequences and scenes.
    </Empty>
  );
  return (
    <>
      <div className="page-head">
        <div><span className="eyebrow">SCENE PLAN</span><h1>{p.book.title}</h1>
          <p className="sub">{plural(chapters.length, 'sequence')} · {film.written} of {p.scenes.length} scenes drafted · {film.pages} / {film.target} pages</p></div>
        <FilmActions disabled={disabled} />
      </div>
      {jobs[0] && <Working job={jobs[0]} />}
      <StoryChecks />
      {film.callbacks.length > 0 && <details className="film-details film-sequence">
        <summary>Setups and payoffs · {film.callbacks.length}{film.callbacks.some((l) => l.warning) && ' · Check scene order'}</summary>
        {film.callbacks.map((link) => <section key={link.id} className="film-list">
          {link.warning && <Badge kind="warning">{link.warning}</Badge>}
          {[link.setup, link.payoff].map((point, i) => point && (
            <button key={point.scene} className="film-note" onClick={() => go('scene', point.scene)}>
              <span className="eyebrow">{i ? 'PAYOFF' : 'SETUP'} · SCENE {point.index + 1}</span>
              {point.beat}
            </button>
          ))}
        </section>)}
      </details>}
      {chapters.map((c, i) => (
        <section className="film-sequence" key={c.id}>
          <div className="row"><span className="eyebrow grow">SEQUENCE {String(i + 1).padStart(2, '0')}</span>
            <Button icon={<Plus />} size="sm" disabled={disabled} onClick={() => add(c.id).catch(fail('Could not add a scene'))}>Add scene</Button></div>
          <h2>{c.title}</h2>
          {c.summary && <p className="muted">{c.summary}</p>}
          <div className="film-list">
            {c.scenes.map((id) => {
              const n = p.scenes.findIndex((s) => s.id === id);
              const s = p.scenes[n];
              if (!s) return null;
              const span = film.spans[id];
              return (
                <div className="film-plan-row" key={id}>
                  <button className="film-scene-link" onClick={() => go('scene', id)}>
                    <span className="film-index">{String(n + 1).padStart(2, '0')}</span>
                    <span className="grow">
                      <span className="primary-text">{s.card.title}</span>
                      {s.card.film?.heading !== s.card.title && <span className="film-slug">{s.card.film?.heading}</span>}
                      {s.card.purpose && <span className="secondary-text">{s.card.purpose}</span>}
                    </span>
                    {s.card.status === 'locked' ? <Lock size={14} /> : span && <Check size={14} />}
                    <span className="film-span">{span ? span.from === span.to ? 'p. ' + span.from : 'pp. ' + span.from + '–' + span.to : 'Planned'}</span>
                    <ChevronRight size={14} />
                  </button>
                  <div className="row">
                    {[-1, 1].map((dir) => <Button key={dir} size="sm" variant="ghost" iconOnly icon={dir === 1 ? <ArrowDown /> : <ArrowUp />} tip={'Move scene ' + (n + 1) + (dir === 1 ? ' down' : ' up')}
                      disabled={disabled || !p.scenes[n + dir]} onClick={() => move(id, dir).catch(fail('Could not reorder scenes'))} />)}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      ))}
    </>
  );
}

function Cast() {
  const { project, go, route, refresh, fail, jobs } = useApp();
  const prompt = usePrompt();
  const p = project!;
  const cast = p.characters.filter((c) => c.bio.name !== 'ACTION');
  const selected = cast.find((c) => c.id === route.id) ?? cast[0];
  const add = async () => {
    const name = await prompt({ title: 'Add a character', label: 'Name on the page', confirmLabel: 'Add', validate: (v) => cast.some((c) => c.bio.name.toUpperCase() === v.toUpperCase()) ? 'This name is already in the cast.' : null });
    if (!name?.trim()) return;
    let i = p.characters.length + 1;
    while (p.characters.some((c) => c.id === 'cast-' + i)) i++;
    await put('/characters/cast-' + i, { bio: { name: name.trim() }, voice: {} });
    await refresh();
    go('characters', 'cast-' + i);
  };
  if (!p.structure.acts.length) return (
    <Empty icon={<Users />} title="Meet the cast" actions={<Button variant="primary" onClick={() => go('dashboard')}>Open film desk</Button>}>
      Plan a film or import a screenplay to start working on voices.
    </Empty>
  );
  return (
    <>
      <div className="page-head">
        <div><span className="eyebrow">CAST &amp; VOICES</span><h1>Who’s speaking?</h1>
          <p className="sub">Give each person a reason to speak and a reason to hold back. Changes guide new drafts and revisions.</p></div>
        <Button icon={<Plus />} disabled={!!jobs.length} onClick={() => add().catch(fail('Could not add a character'))}>Add character</Button>
      </div>
      {selected ? (
        <div className="film-cast">
          <nav aria-label="Cast" className="list">{cast.map((c) => (
            <button key={c.id} className="film-cast-item" aria-current={selected === c ? 'page' : undefined} onClick={() => go('characters', c.id)}>
              {c.bio.name}<small>{plural(p.scenes.filter((s) => s.card.characters.includes(c.id)).length, 'scene')}</small>
            </button>
          ))}</nav>
          <CastMember key={selected.id} person={selected} />
        </div>
      ) : <p className="muted">No speakers in these pages. You can add a silent role here, too.</p>}
    </>
  );
}

function CastMember({ person }: { person: CharacterEntry }) {
  const { markSaved, jobs, refresh, fail } = useApp();
  const { value, set, dirty, reset } = useDraft({ bio: person.bio, voice: person.voice });
  useUnsavedChanges(dirty, 'character edits');
  const [busy, setBusy] = useState(false);
  const { bio, voice } = value;
  const save = async () => {
    setBusy(true);
    try {
      await put('/characters/' + person.id, value);
      await refresh();
      markSaved();
    } finally { setBusy(false); }
  };
  return (
    <fieldset className="film-fields stack" disabled={!!jobs.length || busy}>
      <div className="grid-2">
        <Field label="Cue name" hint="Existing dialogue keeps its cues."><input className="input" value={bio.name} onChange={(e) => set({ ...value, bio: { ...bio, name: e.target.value } })} /></Field>
        <Field label="Role"><input className="input" value={bio.role} onChange={(e) => set({ ...value, bio: { ...bio, role: e.target.value } })} /></Field>
      </div>
      <Field label="What do they want?"><textarea className="input" rows={2} value={bio.want} onChange={(e) => set({ ...value, bio: { ...bio, want: e.target.value } })} /></Field>
      <Field label="Private stakes"><textarea className="input" rows={2} value={bio.need} onChange={(e) => set({ ...value, bio: { ...bio, need: e.target.value } })} /></Field>
      <Field label="How they speak, especially under pressure">
        <ListEditor items={voice.speech_patterns} onChange={(speech_patterns) => set({ bio, voice: { ...voice, speech_patterns } })} placeholder="A change of rhythm, a tactic, a verbal habit…" />
      </Field>
      <Field label="Sample lines" hint="Generated lines preview the voice. Add or edit an example to guide the writer.">
        <ListEditor items={voice.sample_lines} onChange={(sample_lines) => set({ bio, voice: { ...voice, sample_lines } })} placeholder="A line only this person could say" />
      </Field>
      {dirty && <div className="row"><Button variant="primary" disabled={!bio.name.trim()} onClick={() => save().catch(fail('Could not save this voice'))}>Save character</Button><Button variant="ghost" onClick={reset}>Discard</Button></div>}
    </fieldset>
  );
}
