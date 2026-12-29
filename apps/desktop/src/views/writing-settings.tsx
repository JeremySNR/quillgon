import { useState } from 'react';
import { Check } from 'lucide-react';
import type { Book } from '../lib/types';
import { put } from '../lib/api';
import { useApp } from '../lib/app';
import { useResumable } from '../lib/jobs';
import { Button, Field, Working } from '../components/ui';
import { StepError } from '../components/step-error';

type Writing = Book['writing'];
type Composition = NonNullable<Writing['composition']>;
type Direction = NonNullable<Writing['voice_direction']>;
type Portrait = NonNullable<Writing['portraits']>[number];

export function WritingSettings() {
  const { project, job, markSaved, refresh, toast } = useApp();
  const p = project!;
  const [writing, setWriting] = useState(p.book.writing);
  const [person, setPerson] = useState(p.characters[0]?.id ?? '');
  const [voices, setVoices] = useState<Direction[]>([]);
  const [busy, setBusy] = useState(false);
  const patch = (update: Partial<Writing>) => setWriting((prev) => ({ ...prev, ...update }));
  const audition = useResumable('/editor/directions', undefined, (j) => {
    if (j.state === 'done') setVoices(j.result as Direction[]);
  });
  const sketch = useResumable('/editor/portraits', undefined, (j) => {
    if (j.state === 'done') patch({ portraits: j.result as Portrait[] });
  });
  const compositionJob = useResumable('/editor/composition', undefined, (j) => {
    if (j.state === 'done') patch({ composition: j.result as Composition, use_composition: false });
  });
  const running = audition ?? sketch ?? compositionJob;
  const composition = writing.composition;
  const fresh = composition?.source === p.compositionSource;
  const working = busy || !!running;
  const selected = writing.voice_direction;
  const suggest = async (kind: 'directions' | 'portraits' | 'composition') => {
    setBusy(true);
    try {
      if (kind === 'composition') patch({ composition: await job<Composition>('/editor/composition', {}, 'Reading the plan'), use_composition: false });
      else if (kind === 'directions') setVoices(await job<Direction[]>('/editor/directions', {}, 'Trying two openings'));
      else patch({ portraits: await job<Portrait[]>('/editor/portraits', {}, 'Creating portraits') });
    } finally {
      setBusy(false);
    }
  };
  const editPortrait = (i: number, field: keyof Portrait, value: string) => {
    patch({ portraits: writing.portraits?.map((v, j) => i === j ? { ...v, [field]: value } : v) });
  };
  const weight = (id: string, value: string) => {
    const next = { ...writing.scene_weights };
    if (value) next[id] = Number(value);
    else delete next[id];
    patch({ scene_weights: next });
  };
  const save = async () => {
    setBusy(true);
    try {
      await put('/book', { book: { writing } });
      markSaved();
      await refresh();
      toast({ kind: 'success', message: 'Writing settings saved' });
    } catch (e) {
      toast({ kind: 'error', message: 'Writing settings could not be saved', detail: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };
  const flexible = p.book.adaptive?.enabled && !p.book.adaptive.length && p.book.kind === 'novel';
  return (
    <div className="stack lg">
      {p.directForm && <div className="card stack">
        <h3>Direct draft</h3>
        <p className="muted">The draft uses the brief, any voice chosen before you started and the previous chapters. The scene controls below apply to planned writing.</p>
      </div>}
      {!p.directForm && <div className="card stack">
        <h3>Memory and pace</h3>
        <p className="muted">Changes apply the next time you write. They leave existing pages alone.</p>
        <label className="row"><input type="checkbox" checked={writing.remember_prose ?? !!(p.book.adaptive?.enabled && p.book.kind === 'novel')} onChange={(e) => patch({ remember_prose: e.target.checked })} /> Remind the writer what happened on earlier pages</label>
        {flexible ? <p className="muted">Each scene finds its own length. To set targets, choose “Aim for a word count” in Adaptive writing.</p> : <>
        <label className="row"><input type="checkbox" checked={!!writing.variable_lengths} onChange={(e) => patch({ variable_lengths: e.target.checked })} /> Give turning points and payoffs more room</label>
        {writing.variable_lengths && p.scenes.length > 0 && (
          <details className="advanced">
            <summary>Adjust the space given to individual scenes</summary>
            <div className="stack">
              <p className="muted">Leave a box empty for automatic pacing. A weight of 2 gives twice as much space as 1. The total target stays at {p.book.target_words.toLocaleString()} words.</p>
              {p.scenes.map((s, i) => <label key={s.id} className="row">
                <span className="grow">{i + 1} · {s.card.title}</span>
                <input className="input num" style={{ width: 90 }} type="number" min={.1} max={4} step={.1} placeholder="Auto" value={writing.scene_weights?.[s.id] ?? ''} onChange={(e) => weight(s.id, e.target.value)} />
              </label>)}
            </div>
          </details>
        )}
        </>}
      </div>}
      <div className="card stack">
        <h3>Voice and scene notes</h3>
        <p className="muted">Read the plan once to suggest how the novel might sound and where each scene could slow down or move quickly. Each writer sees only the note for that scene.</p>
        <div><Button onClick={() => suggest('composition')} disabled={working || !p.scenes.length}>
          {composition ? 'Suggest new scene notes' : 'Suggest voice and scene notes'}
        </Button></div>
        {!p.scenes.length && <p className="muted">Plan the scenes first.</p>}
        <StepError path="/editor/composition" hidden={working} />
        {composition && <>
          {!fresh && <p role="alert">The outline or book brief changed. These notes are inactive. Generate new ones to use them.</p>}
          <label className="row"><input type="checkbox" checked={fresh && !!writing.use_composition} disabled={!fresh}
            onChange={(e) => patch({ use_composition: e.target.checked })} /> Use these notes for future drafts</label>
          {writing.use_voice && selected && <p className="muted">Your chosen voice “{selected.title}” takes priority. The scene notes still apply when enabled.</p>}
          <Field label="Narrative direction">
            <textarea className="textarea" rows={4} maxLength={800} value={composition.direction}
              onChange={(e) => patch({ composition: { ...composition, direction: e.target.value } })} />
          </Field>
          <details className="advanced">
            <summary>Voice sample and {composition.notes.length} scene notes</summary>
            <div className="stack">
              <Field label="Fictional sample for tone and rhythm">
                <textarea className="textarea prose" rows={7} maxLength={1800} value={composition.sample}
                  onChange={(e) => patch({ composition: { ...composition, sample: e.target.value } })} />
              </Field>
              {composition.notes.map((n) => (
                <Field key={n.scene} label={p.scenes.find((s) => s.id === n.scene)?.card.title || n.scene}>
                  <textarea className="textarea" rows={3} maxLength={650} value={n.action}
                    onChange={(e) => patch({ composition: { ...composition,
                      notes: composition.notes.map((v) => v.scene === n.scene ? { ...v, action: e.target.value } : v),
                    } })} />
                </Field>
              ))}
            </div>
          </details>
        </>}
      </div>
      <div className="card stack">
        <h3>Private lives</h3>
        <p className="muted">Give each viewpoint a particular habit of attention. These inventions are suggestions for the writer. Check them against your story before saving.</p>
        <div><Button onClick={() => suggest('portraits')} disabled={working || !p.characters.length}>{writing.portraits?.length ? 'Suggest new portraits' : 'Suggest portraits'}</Button></div>
        {!p.characters.length && <p className="muted">Choose the cast first.</p>}
        <StepError path="/editor/portraits" hidden={working} />
        {p.characters.length > 0 && (
          <>
            <details className="advanced">
              <summary>Add a detail of your own</summary>
              <div className="stack">
                <Field label="Whose perspective?">
                  <select className="select" value={person} onChange={(e) => setPerson(e.target.value)}>
                    {p.characters.map((c) => <option key={c.id} value={c.id}>{c.bio.name}</option>)}
                  </select>
                </Field>
                <Field label="What would they notice here that the others would miss?" hint="An optional detail from work or home. Fictionalise it first. The detail saves with the book and goes to the model when you enable portraits.">
                  <textarea className="textarea" maxLength={600} value={writing.observations?.[person] ?? ''} onChange={(e) => patch({ observations: { ...writing.observations, [person]: e.target.value } })} />
                </Field>
              </div>
            </details>
            <label className="row"><input type="checkbox" checked={!!writing.use_portraits} onChange={(e) => patch({ use_portraits: e.target.checked })} /> Use the viewpoint character’s portrait and your details</label>
            {writing.portraits?.map((v, i) => (
              <details key={v.character} className="advanced">
                <summary>{p.characters.find((c) => c.id === v.character)?.bio.name ?? v.character}</summary>
                <div className="stack">
                  <Field label="What they notice"><textarea className="textarea" value={v.notices} maxLength={500} onChange={(e) => editPortrait(i, 'notices', e.target.value)} /></Field>
                  <Field label="A private memory"><textarea className="textarea" value={v.memory} maxLength={600} onChange={(e) => editPortrait(i, 'memory', e.target.value)} /></Field>
                  <Field label="Where belief and habit part ways"><textarea className="textarea" value={v.contradiction} maxLength={500} onChange={(e) => editPortrait(i, 'contradiction', e.target.value)} /></Field>
                </div>
              </details>
            ))}
          </>
        )}
      </div>
      <div className="card stack">
        <h3>Narrative voice</h3>
        <p className="muted">Hear the same opening in two voices. Choose one as a guide to rhythm and distance, or stick with your own samples.</p>
        <div><Button onClick={() => suggest('directions')} disabled={working || !p.scenes.length}>Try two openings</Button></div>
        {!p.scenes.length && <p className="muted">Plan the first scene to try voices.</p>}
        <StepError path="/editor/directions" hidden={working} />
        {voices.map((v, i) => (
          <div className="stack editor-proposal" key={i}>
            <h4>{v.title}</h4>
            <p>{v.direction}</p>
            <div className="serif voice-audition" tabIndex={0}>{v.sample}</div>
            <div><Button onClick={() => patch({ use_voice: true, voice_direction: v })} disabled={writing.use_voice && selected?.sample === v.sample}>Choose this voice</Button></div>
          </div>
        ))}
        {selected && <>
          <label className="row"><input type="checkbox" checked={!!writing.use_voice} onChange={(e) => patch({ use_voice: e.target.checked })} /> Use “{selected.title}” as a voice reference</label>
          <Field label="Direction for the writer"><textarea className="textarea" maxLength={800} value={selected.direction} onChange={(e) => patch({ voice_direction: { ...selected, direction: e.target.value } })} /></Field>
          <Field label="A habit to avoid"><input className="input" maxLength={400} value={writing.voice_avoid ?? ''} onChange={(e) => patch({ voice_avoid: e.target.value })} /></Field>
          <details className="advanced"><summary>Choose a passage from this opening</summary>
            <p className="muted">Keep the lines you want the writer to hear. The first 1,050 characters guide future drafts and edits.</p>
            <textarea className="textarea prose" aria-label="Selected voice sample" rows={10} maxLength={10000} value={selected.sample} onChange={(e) => patch({ voice_direction: { ...selected, sample: e.target.value } })} />
          </details>
        </>}
      </div>
      {working && <Working job={running} fallback="Updating writing settings" />}
      <div className="btn-row">
        <Button icon={<Check />} variant="primary" disabled={working} onClick={save}>Save writing settings</Button>
        <span className="muted">Each suggestion uses an AI request. Saving uses none.</span>
      </div>
    </div>
  );
}
