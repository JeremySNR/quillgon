import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Check, FileText, Lock, LockOpen, PenLine, Trash2, WandSparkles } from 'lucide-react';
import { isSlugLine, layoutScreenplay, scriptChecks } from '@quillgon/core/screenplay';
import type { Screenplay } from '@quillgon/core';
import { Badge, Button, Dialog, Field, Segmented, TagSelect, Working } from '../components/ui';
import { useConfirm } from '../components/confirm';
import { ProseSideBySide } from '../components/diff';
import { useProseAutosave } from '../hooks/use-prose-autosave';
import { useSceneDetail } from '../hooks/use-scene-detail';
import { useApp, errorMessage } from '../lib/app';
import { del, get, post, put, subscribe } from '../lib/api';
import { useResumable } from '../lib/jobs';
import { useUnsavedChanges } from '../lib/unsaved';
import { plural } from '../lib/util';
import type { SceneCard, SceneDetail } from '../lib/types';
import { ScriptSheet } from './film-pages';

type Rewrite = Awaited<ReturnType<Screenplay['revision']>>;
type Read = ReturnType<Screenplay['notes']>;
const sizes = [
  [0.32, 'Glimpse'], [0.7, 'Brief'], [1.25, 'Standard'], [2.3, 'Extended'],
] as const;

export function FilmScene({ id }: { id: string }) {
  const { project, go, markSaveFailed, markSaved, job, jobs, fail, refresh, toast, focus, setFocus } = useApp();
  const p = project!;
  const film = p.film!;
  const confirm = useConfirm();
  const [mode, setMode] = useState<'page' | 'edit' | 'plan'>(film.spans[id] ? 'page' : 'plan');
  const [direction, setDirection] = useState('');
  const [lineChange, setLineChange] = useState(0);
  const [proposed, setProposed] = useState<Rewrite>();
  const [notes, setNotes] = useState<Read>(null);
  const [stream, setStream] = useState('');
  const [busy, setBusy] = useState(false);
  const textArea = useRef<HTMLTextAreaElement>(null);
  const base = '/scenes/' + id;
  const revise = '/film/' + id + '/revise';
  const prose = useProseAutosave<SceneDetail>({
    docKey: id,
    save: (key, body, { keepalive }) => put('/scenes/' + key + '/prose', { body }, { keepalive }),
    onSaved: () => markSaved(),
    onError: (e, _key, retry) => {
      markSaveFailed(errorMessage(e));
      toast({ kind: 'error', message: 'Script edits are unsaved', detail: errorMessage(e), action: { label: 'Retry', run: () => void retry() } });
    },
  });
  const { detail, card, setCard, cardDirty, load, accept, discardCard, loadError } = useSceneDetail(id, { refreshKey: p.scenes, prose });
  useUnsavedChanges(cardDirty, 'scene plan');
  useUnsavedChanges(prose.hasUnsaved, 'script edits', { inApp: false, flush: prose.flush });
  useResumable(revise, undefined, (finished) => setProposed(finished.result as Rewrite));
  useEffect(() => {
    let live = true;
    get<{ notes: Read }>('/film/notes/' + id).then((d) => { if (live) setNotes(d.notes); }, () => { if (live) setNotes(null); });
    return () => { live = false; };
  }, [id, detail?.prose?.body]);
  useEffect(() => subscribe((type, data) => {
    if (type === 'draft' && (data.scene ?? data.id) === id) setStream(data.text ?? '');
  }), [id]);
  const body = prose.text;
  const proof = useMemo(() => layoutScreenplay([{ id, body }]), [id, body]);
  const adjustment = lineChange < 0 && proof.rows + lineChange < 5 ? 0 : lineChange;
  const local = useMemo(() => scriptChecks([{ id, body }]), [id, body]);
  const span = film.spans[id];
  const index = p.scenes.findIndex((s) => s.id === id);
  const written = !!body.trim();
  const working = jobs.length > 0 || busy;
  const locked = !!card && (card.status === 'locked' || card.lock !== 'none');
  const heading = card?.film?.heading ?? '';
  const headingOK = isSlugLine(heading) && (heading.startsWith('.') || /\s[-–—]\s*\S+/.test(heading));
  const suggestions = film.coverage?.stale ? [] : film.coverage?.coverage.priorities.filter((n) => n.scene === id) ?? [];

  if (loadError) return <div className="stack"><p>{loadError}</p><Button onClick={() => go('build')}>Return to scene plan</Button></div>;
  if (!detail || !card) return <Working fallback="Loading the scene…" />;
  const update = (fields: Partial<SceneCard>) => setCard({ ...card, ...fields });
  const doWork = async (work: () => Promise<void>) => {
    setBusy(true);
    try {
      if (!(await prose.flush())) return;
      await work();
    } catch (e) {
      fail('Could not update the scene')(e);
    } finally { setBusy(false); }
  };
  const saveCard = () => doWork(async () => {
    const { scene } = await put<{ scene: SceneDetail }>(base + '/card', { card: { ...card, pov: card.characters[0] ?? card.pov } });
    accept(scene);
    await refresh();
    markSaved();
  });
  const toggle = () => doWork(async () => {
    const status = locked ? 'draft' : 'locked';
    accept(await post(base + '/status', { status, lock: locked ? 'none' : 'both' }));
    await refresh();
  });
  const write = () => doWork(async () => {
    try {
      await job(base + '/write', {}, 'Scene draft');
      await load();
      setMode('page');
    } finally { setStream(''); }
  });
  const request = (dialogueOnly = false) => doWork(async () => {
    setProposed(await job<Rewrite>(revise, { direction, dialogueOnly, lineChange: dialogueOnly ? 0 : adjustment }, dialogueOnly ? 'Dialogue rehearsal' : 'Revision'));
  });
  const apply = (preview: Rewrite) => doWork(async () => {
    await post('/film/' + id + '/apply', { body: preview.body, version: preview.version });
    setProposed(undefined);
    setLineChange(0);
    setDirection('');
    await load();
    await refresh();
    setMode('page');
    toast({ kind: 'success', message: 'Revision applied', detail: 'The previous draft is in History.' });
  });
  const remove = async () => {
    if (!await confirm({ title: 'Delete this scene?', message: 'Remove the scene plan and any written pages. A copy will remain in History.', confirmLabel: 'Delete scene', danger: true })) return;
    await doWork(async () => {
      await del(base);
      prose.discard();
      await refresh();
      go('build');
    });
  };
  const jump = (line: number) => {
    setMode('edit');
    requestAnimationFrame(() => {
      const area = textArea.current;
      if (!area) return;
      const lines = body.split('\n');
      const from = lines.slice(0, line - 1).reduce((n, s) => n + s.length + 1, 0);
      area.focus();
      area.setSelectionRange(from, from + (lines[line - 1]?.length ?? 0));
      area.scrollTop = Math.max(0, (line - 3) * parseFloat(getComputedStyle(area).lineHeight));
    });
  };

  return (
    <>
      <div className="page-head">
        <div>
          <span className="eyebrow">SCENE {index + 1} OF {p.scenes.length}{span && ' / ' + (span.from === span.to ? 'PAGE ' + span.from : 'PAGES ' + span.from + '–' + span.to)}</span>
          <h1>{card.title}</h1>
        </div>
        <div className="row">
          <Button size="sm" iconOnly icon={<ArrowLeft />} tip="Previous scene" disabled={!detail.prev} onClick={() => go('scene', detail.prev!)} />
          <Button size="sm" iconOnly icon={<ArrowRight />} tip="Next scene" disabled={!detail.next} onClick={() => go('scene', detail.next!)} />
          <Button size="sm" icon={locked ? <LockOpen /> : <Lock />} disabled={working || cardDirty} onClick={toggle}>{locked ? 'Unlock' : 'Lock'}</Button>
          {focus && <Button size="sm" onClick={() => setFocus(false)}>Exit focus</Button>}
        </div>
      </div>
      <div className="film-workbench">
        <div className="stack">
          <div className="film-toolbar">
            <Segmented value={mode} options={[{ value: 'page', label: 'Preview' }, { value: 'edit', label: 'Fountain' }, { value: 'plan', label: 'Scene plan' }]} onChange={setMode} />
            {cardDirty ? <Badge kind="warning">Plan unsaved</Badge> : locked ? <Badge icon={<Lock />}>Locked</Badge> : written && <span className="muted">{plural(proof.rows, 'line')} · {prose.status === 'saved' ? 'Saved' : prose.status === 'error' ? 'Save failed' : 'Saving…'}</span>}
          </div>
          {mode === 'plan' ? (
            <fieldset className="film-fields stack" disabled={locked || working}>
              <Field label="Working title"><input className="input" value={card.title} onChange={(e) => update({ title: e.target.value })} /></Field>
              <Field label="Scene heading" hint={written ? 'For future drafts. To change the page, edit the heading in Fountain too.' : 'Use INT. or EXT. and include the time of day.'}>
                <input className="input mono" value={heading} onChange={(e) => update({ film: { ...card.film, heading: e.target.value.toUpperCase(), weight: card.film?.weight ?? 1.25 } })} />
              </Field>
              <Field label="Cast in this scene">
                <TagSelect value={card.characters.filter((person) => p.characters.find((c) => c.id === person)?.bio.name !== 'ACTION')}
                  options={p.characters.filter((c) => c.bio.name !== 'ACTION').map((c) => ({ id: c.id, label: c.bio.name }))}
                  onChange={(characters) => update({ characters, film: card.film && { ...card.film, heard_only: card.film.heard_only?.filter((id) => characters.includes(id)) } })} />
              </Field>
              {card.film && card.characters.some((id) => p.characters.some((c) => c.id === id && c.bio.name !== 'ACTION')) && (
                <Field label="Heard only" hint="A voice on the phone or offscreen. Keep these characters out of the visible action.">
                  <TagSelect value={card.film.heard_only ?? []} options={p.characters.filter((c) => c.bio.name !== 'ACTION' && card.characters.includes(c.id)).map((c) => ({ id: c.id, label: c.bio.name }))}
                    onChange={(heard_only) => update({ film: { ...card.film!, heard_only } })} />
                </Field>
              )}
              <Field label="Pressure"><textarea className="input" rows={3} value={card.purpose} onChange={(e) => update({ purpose: e.target.value })} placeholder="What does someone need right now? Who or what resists?" /></Field>
              <Field label="What goes unsaid?"><textarea className="input" rows={2} value={card.unsaid ?? ''} onChange={(e) => update({ unsaid: e.target.value })} /></Field>
              <Field label="What changes by the cut?"><textarea className="input" rows={2} value={card.outcome} onChange={(e) => update({ outcome: e.target.value })} /></Field>
              {card.film?.callbacks?.map((beat, i) => (
                <Field key={beat.id} label={(beat.kind === 'setup' ? 'Setup' : 'Payoff') + ' · ' + beat.id}>
                  <textarea className="input" rows={2} value={beat.beat} onChange={(e) => update({
                    film: { ...card.film!, callbacks: card.film!.callbacks!.map((b, j) => i === j ? { ...b, beat: e.target.value } : b) },
                  })} />
                </Field>
              ))}
              {card.film?.story?.map((q, i) => <details key={q.id} className="film-details">
                <summary>{q.question}</summary>
                {(['show', 'consequence'] as const).map((part) => {
                  const by = part === 'show' ? 'show_by' : 'consequence_by';
                  const physical = part === 'show' ? 'show_action' : 'consequence_action';
                  const here = part === 'consequence' || q.setup === card.id;
                  const location = here ? card : p.scenes.find((s) => s.card.id === q.setup)?.card;
                  const cast = location?.characters;
                  const voiceOnly = q[by] && location?.film?.heard_only?.includes(q[by]);
                  const change = (field: typeof part | typeof by | typeof physical, value?: string | boolean) => update({
                    film: { ...card.film!, story: card.film!.story!.map((link, j) => i === j ? { ...link, [field]: value } : link) },
                  });
                  return <div key={part} className="stack">
                    <Field label={part === 'show' ? 'Cause in ' + q.setup : 'Consequence here'}>
                      <textarea className="input" rows={3} value={q[part]} onChange={(e) => change(part, e.target.value)} />
                    </Field>
                    <Field label={part === 'show' ? 'Who sets this up?' : 'Who acts on it?'}>
                      <select className="input" value={q[by] ?? ''} onChange={(e) => change(by, e.target.value || undefined)}>
                        <option value="">No particular character</option>
                        {q[by] && !cast?.includes(q[by]) && <option value={q[by]}>No longer in this scene</option>}
                        {p.characters.filter((c) => cast?.includes(c.id) && c.bio.name !== 'ACTION')
                          .map((c) => <option key={c.id} value={c.id}>{c.bio.name}</option>)}
                      </select>
                    </Field>
                    <label className="film-check"><input type="checkbox" checked={!!q[physical]}
                      onChange={(e) => change(physical, e.target.checked || undefined)} />
                      <span>Require physical action<small>{voiceOnly && q[physical]
                        ? 'This person is heard only. Choose a visible performer or clear this option.'
                        : 'Dialogue alone cannot establish this event.'}</small></span>
                    </label>
                  </div>;
                })}
                <Button size="sm" onClick={() => update({ film: { ...card.film!, story: card.film!.story!.filter((_, j) => i !== j) } })}>Remove check</Button>
              </details>)}
              {card.film?.pace && <Field label="Pacing" hint={card.film.pace.cut + ' Give the space to ' + card.film.pace.to + '.'}>
                <Button size="sm" onClick={() => update({ film: { ...card.film!, pace: undefined } })}>Restore original length share</Button>
              </Field>}
              <Field label="Relative length" hint="Quillgon divides the remaining pages among unwritten scenes.">
                <select className="select" value={card.film?.weight ?? 1.25} onChange={(e) => update({ film: { ...card.film, heading, weight: +e.target.value } })}>
                  {sizes.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                  {card.film && !sizes.some(([v]) => v === card.film?.weight) && <option value={card.film.weight}>As imported</option>}
                </select>
              </Field>
              {cardDirty && <div className="row">
                <Button variant="primary" disabled={!headingOK || !card.title.trim()} icon={<Check />} onClick={saveCard}>Save scene plan</Button>
                <Button variant="ghost" onClick={discardCard}>Discard</Button>
                {!headingOK && <span className="muted">Include the location and time of day.</span>}
              </div>}
              <div><Button size="sm" variant="ghost" disabled={cardDirty} icon={<Trash2 />} onClick={remove}>Delete scene</Button></div>
            </fieldset>
          ) : mode === 'edit' ? (
            <>
              <textarea className="film-editor" aria-label="Fountain scene" spellCheck ref={textArea} value={body} readOnly={locked || busy}
                placeholder={heading + '\n\nA line of action in the present tense.\n\nSPEAKER\nOne line of dialogue.'}
                onChange={(e) => prose.edit(e.target.value)} />
              <p className="muted">Blank lines separate action and dialogue. Set the cue in capitals, then put speech directly underneath. Put a parenthetical on its own line beneath the cue. Changes save automatically.</p>
            </>
          ) : !written ? <div className="film-ears"><p>This scene has no pages yet. Write it from the scene plan or begin in Fountain.</p></div> : (
            <>
              <div className="film-paper-stage">{proof.pages.map((lines, i) => <ScriptSheet key={i} lines={lines} number={i + 1} />)}</div>
              <p className="muted">This preview starts the scene on a fresh page. See Script pages for the full layout.</p>
            </>
          )}
        </div>
        <aside className="stack">
          {jobs[0] && <Working job={jobs[0]} />}
          {stream && jobs.length > 0 && <pre className="film-live">{stream.slice(-680)}</pre>}
          {!written ? (
            <>
              <Button variant="primary" icon={<PenLine />} disabled={working || locked || cardDirty || !headingOK} onClick={write}>Write scene</Button>
              {mode !== 'edit' && <Button disabled={locked} onClick={() => {
                setMode('edit');
                if (heading && !cardDirty) prose.edit(heading + '\n\n');
                requestAnimationFrame(() => textArea.current?.focus());
              }}>Start writing by hand</Button>}
            </>
          ) : (
            <>
              {span && <Button icon={<FileText />} onClick={() => go('outline', String(span.from))}>Open in script</Button>}
              {!locked && (
                <div className="stack film-ears">
                  <Field label="Revision direction" hint="Compare the result before changing your pages.">
                    <textarea className="input" rows={4} placeholder="What should this scene do differently?" value={direction} onChange={(e) => setDirection(e.target.value)} />
                  </Field>
                  <Field label="Revision length" hint="An aim for this scene. Check the actual page count in the preview.">
                    <select className="select" value={adjustment} onChange={(e) => setLineChange(+e.target.value)}>
                      {[-54, -27, -14, 0, 14, 27, 54].filter((n) => n >= 0 || proof.rows + n >= 5).map((n) => (
                        <option key={n} value={n}>{n === 0 ? 'Same length' :
                          (n < 0 ? 'Trim ' : 'Add ') + (Math.abs(n) === 54 ? '1 page' : Math.abs(n) === 27 ? '½ page' : '¼ page')}
                          {' · ' + plural(proof.rows + n, 'line')}</option>
                      ))}
                    </select>
                  </Field>
                  <Button icon={<WandSparkles />} variant="primary" disabled={!direction.trim() || working || cardDirty} onClick={() => request()}>Preview revision</Button>
                  {local.dialogueWords > 0 && p.mode !== 'offline' && (
                    <>
                      <Button disabled={working || cardDirty} onClick={() => request(true)}>Rehearse dialogue</Button>
                      <p className="muted">Try new readings of spoken lines only. Direction is optional. Includes two blind AI comparisons.</p>
                    </>
                  )}
                </div>
              )}
              {suggestions.map((n, i) => <div key={i} className="stack film-ears">
                <h3>Table read · {n.category}</h3><q>{n.quote}</q><p>{n.problem}</p><p>{n.direction}</p>
                {!locked && <Button size="sm" onClick={() => setDirection(n.direction)}>Use direction</Button>}
              </div>)}
              {notes?.storyReview && prose.status === 'saved' && <details className="film-details">
                <summary>{{ corrected: 'Story correction accepted', alternate: 'Other take kept for story', original: 'Original draft kept after story check' }[notes.storyReview.result]}</summary>
                {notes.storyReview.reasons.map((reason, i) => <p key={i} className="muted">{reason}</p>)}
              </details>}
              {notes?.continuityReview && prose.status === 'saved' && (
                <details className="film-details" open={!notes.continuityReview.fixed}>
                  <summary>{notes.continuityReview.fixed ? 'Continuity correction accepted' : 'Check the continuity of this scene'}</summary>
                  {notes.continuityReview.conflicts.map((issue, i) => <div className="film-note" key={i}>
                    <span className="eyebrow">First draft</span><q>{issue.quote}</q>
                    {issue.copiedNote ? <span className="eyebrow">Copied private note</span> :
                      <><span className="eyebrow">Earlier pages or plan</span><q>{issue.evidence}</q></>}
                    <span>{issue.correction}</span>
                    {!locked && !notes.continuityReview!.fixed && <div><Button size="sm" onClick={() => setDirection(issue.correction)}>Use direction</Button></div>}
                  </div>)}
                  {notes.continuityReview.reasons.map((r, i) => <p key={i} className="muted">{r}</p>)}
                </details>
              )}
              {notes && !notes.evidenceOnly && prose.status === 'saved' && (
                <details className="film-details">
                  <summary>Draft notes</summary>
                  <div className="stack">
                    <p className="muted">{plural(notes.attempts, 'draft')} · {notes.targetRows} lines planned</p>
                    {notes.continuity && <p>{notes.continuity}</p>}
                    {notes.keep && <p><strong>Worth keeping</strong> · “{notes.keep}”</p>}
                    {notes.takes && <>
                      <p>Kept take {notes.takes.kept} · {notes.takes.rows.join(' and ')} lines</p>
                      {notes.takes.reasons.map((reason, i) => <p key={i} className="muted">{reason}</p>)}
                    </>}
                    {notes.edits.length > 0 && (
                      <details className="film-details">
                        <summary>Line suggestions · {notes.edits.length}</summary>
                        {notes.edits.map((edit, i) => <div className="film-note" key={i}>
                          <q>{edit.quote}</q>
                          <span className="film-direction"><ArrowRight size={14} /> {edit.replacement}</span>
                          <span>{edit.reason}</span>
                        </div>)}
                      </details>
                    )}
                    {notes.reasons.length > 0 && <p>{notes.decision === 'edited' ? 'Dialogue edit accepted' : 'Original dialogue kept'}</p>}
                    {notes.reasons.map((reason, i) => <p key={i} className="muted">{reason}</p>)}
                  </div>
                </details>
              )}
              {local.notes.length > 0 && <div className="film-list">{local.notes.slice(0, 12).map((n, i) => (
                <button key={i} className="film-note" onClick={() => jump(n.line)}>
                  <span className="eyebrow">{n.kind.toUpperCase()} · LINE {n.line}</span>{n.message}
                </button>
              ))}</div>}
            </>
          )}
        </aside>
      </div>
      {proposed && <Dialog wide title="Compare scene drafts" onClose={() => setProposed(undefined)} footer={<>
        <Button disabled={busy} onClick={() => setProposed(undefined)}>Keep original</Button>
        <Button variant="primary" disabled={working || locked || cardDirty || proposed.original !== body || proposed.original === proposed.body} onClick={() => apply(proposed)}>Apply revision</Button>
      </>}>
        {proposed.original !== body && <p className="muted">The script has changed. Request a fresh revision to protect the current text.</p>}
        {proposed.length && <p className="film-length-comparison">
          <strong>Script pages</strong> {proposed.length.before} → {proposed.length.after} of {proposed.length.target}
          <span>Scene lines {proposed.length.originalRows} → {proposed.length.revisedRows}</span>
        </p>}
        {proposed.rehearsal && (
          <div className="stack">
            {proposed.rehearsal.changes > 0 && <p>{plural(proposed.rehearsal.changes, 'spoken line')} changed. {proposed.rehearsal.winner === 'b' ? 'Both readings preferred the revision.' : proposed.rehearsal.winner === 'a' ? 'Both readings preferred the original.' : 'The readings had no clear winner.'}</p>}
            {proposed.rehearsal.reasons.map((r, i) => <p className="muted" key={i}>{r}</p>)}
          </div>
        )}
        <div className="film-comparison"><ProseSideBySide before={proposed.original} after={proposed.body} /></div>
      </Dialog>}
    </>
  );
}
