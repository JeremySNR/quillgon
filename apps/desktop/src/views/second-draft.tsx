import { useCallback, useEffect, useState } from 'react';
import { BookOpenCheck, Check, Feather } from 'lucide-react';
import type { EditorialSession } from '@quillgon/core';
import { get, post } from '../lib/api';
import { useApp } from '../lib/app';
import { useResumable } from '../lib/jobs';
import { plural } from '../lib/util';
import { Button, Field, Working } from '../components/ui';
import { ProseDiff, ProseSideBySide } from '../components/diff';
import { StepError } from '../components/step-error';

export function SecondDraft({ onSaved }: { onSaved: () => void }) {
  const { project, job, refresh, toast } = useApp();
  const [session, setSession] = useState<EditorialSession | null>();
  const [focus, setFocus] = useState('');
  const [repetitions, setRepetitions] = useState(true);
  const [pass, setPass] = useState<'' | 'relationships' | 'resistance'>('');
  const [budget, setBudget] = useState('1');
  const [count, setCount] = useState('5');
  const [selected, setSelected] = useState<number[]>([]);
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const [ack, setAck] = useState(false);
  const [error, setError] = useState('');
  const show = useCallback((s: EditorialSession | null) => {
    setSession(s);
    setSelected(s?.preview?.selected ?? s?.letter.proposals.map((_, i) => i) ?? []);
    setNotes(s?.preview?.notes ?? '');
    setAck(false);
  }, []);
  const load = useCallback(async () => {
    try {
      show(await get<EditorialSession | null>('/editor'));
      setError('');
    } catch (e) {
      setError((e as Error).message);
    }
  }, [show]);
  useEffect(() => { void load(); }, [load]);
  const plan = useResumable('/editor/plan', undefined, () => void load());
  const draft = useResumable('/editor/preview', undefined, () => void load());
  const running = plan ?? draft;
  const working = busy || !!running;
  const preview = session?.preview;
  const review = preview?.review;
  const warnings = [...(preview?.warnings ?? []), ...(review?.conflicts.map((c) => `${c.scene} · ${c.problem}`) ?? [])];
  const needsPreview = !preview || preview.notes !== notes || selected.join() !== preview.selected.join();
  const scenes = project!.scenes;
  const sceneName = (id: string) => {
    const i = scenes.findIndex((s) => s.id === id);
    return i < 0 ? id : `Scene ${i + 1} · ${scenes[i].card.title}`;
  };
  const generate = async () => {
    setBusy(true);
    try {
      const result = session
        ? await job<EditorialSession>('/editor/preview', { id: session.id, selected, notes }, 'The second draft')
        : await job<EditorialSession>('/editor/plan', { maxScenes: Number(count), budgetUSD: Number(budget), focus, repetitions, pass: pass || undefined }, 'The editorial letter');
      show(result);
    } finally {
      setBusy(false);
    }
  };
  const exportPanel = async () => {
    if (!session || !preview) return;
    try {
      const { dir } = await post<{ dir: string }>('/editor/panel', { id: session.id, previewId: preview.id });
      toast({ kind: 'success', message: 'Five blind copies saved. Share only individual reader files.', detail: dir });
    } catch (e) {
      toast({ kind: 'error', message: 'Could not export the panel', detail: (e as Error).message });
    }
  };
  const finish = async (accept: boolean) => {
    if (!session) return;
    setBusy(true);
    setError('');
    try {
      if (accept) {
        await post('/editor/accept', { id: session.id, previewId: preview!.id, acknowledge: ack });
        toast({ kind: 'success', message: 'Second draft saved', detail: 'You can undo the whole revision in History.' });
      } else {
        await post('/editor/discard', { id: session.id });
        toast({ kind: 'info', message: 'Manuscript unchanged' });
      }
      show(null);
      await refresh();
      if (accept) onSaved();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const choose = (i: number) => {
    setSelected(selected.includes(i) ? selected.filter((j) => j !== i) : [...selected, i].sort((a, b) => a - b));
    setAck(false);
  };
  const invalid = !Number.isInteger(Number(count)) || +count < 1 || +count > 20 || !(+budget >= .01 && +budget <= 100);
  const chosen = session?.letter.proposals.flatMap((p, i) => selected.includes(i) ? p.changes : []) ?? [];
  return (
    <section className="card stack second-draft" aria-label="Second draft">
      <div className="row wrap">
        <Feather size={17} />
        <h3 className="grow">{session ? 'Editorial letter' : 'Second draft'}</h3>
        {session && <span className="muted num">About ${session.spent.toFixed(3)} of ${session.options.budgetUSD.toFixed(2)}</span>}
        {session && <Button variant="ghost" disabled={working} onClick={() => finish(false)}>Keep the original</Button>}
      </div>
      {error && <div role="alert">{error} <Button onClick={load}>Reload letter</Button></div>}
      {session === null && (
        <>
          <p className="muted">Read the whole novel for changes worth making. You choose what to preview and whether to save it. Locked scenes stay as they are.</p>
          <Field label="Type of edit">
            <select className="input" disabled={working} value={pass} onChange={(e) => setPass(e.target.value as typeof pass)}>
              <option value="">Developmental edit · Rework linked scenes</option>
              <option value="relationships">Private lives · Deepen one relationship</option>
              <option value="resistance">A difficult choice · Make a turning point believable</option>
            </select>
          </Field>
          {pass && <p className="muted">The editor suggests individual passages, then reads them together for conflicts. Preview checks each affected scene. The rest of the prose stays exactly as written.</p>}
          {pass === 'resistance' && <Field label="Which decision feels unearned?" hint="Leave blank to use the weakest moment from the latest reading of these exact pages.">
            <textarea className="textarea" maxLength={2000} rows={3} value={focus} onChange={(e) => setFocus(e.target.value)} />
          </Field>}
          <details className="advanced">
            <summary>Priorities and spending limit</summary>
            <div className="stack">
              {pass !== 'resistance' && <Field label="What do you want the editor to look at?">
                <textarea className="textarea" maxLength={2000} rows={2} value={focus} onChange={(e) => setFocus(e.target.value)} />
              </Field>}
              <div className="grid-2">
                <Field label="Maximum scenes"><input className="input num" type="number" min={1} max={20} value={count} onChange={(e) => setCount(e.target.value)} /></Field>
                <Field label="Letter and previews (USD)" hint="Uses the prices under AI and cost. Stops before a request could exceed your limit."><input className="input num" type="number" min={.01} max={100} step={.01} value={budget} onChange={(e) => setBudget(e.target.value)} /></Field>
              </div>
              {!pass && <label className="row"><input type="checkbox" checked={repetitions} onChange={() => setRepetitions(!repetitions)} /> Look for repeated dramatic moves</label>}
            </div>
          </details>
          <div className="btn-row">
            <Button onClick={generate} disabled={working || invalid}>Plan a second draft</Button>
            <span className="muted">{invalid ? 'Choose 1–20 scenes and a limit between $0.01 and $100.' : `Up to ${plural(+count, 'scene')} · $${(+budget).toFixed(2)} limit`}</span>
          </div>
        </>
      )}
      {session && (
        <>
          {session.options.pass === 'resistance' && <div><strong>Decision under review</strong><p>{session.options.focus}</p></div>}
          <div className="editor-strength"><strong>{session.options.pass ? 'Editorial reading' : 'Protect'}</strong><p>{session.letter.strengths}</p></div>
          {session.letter.repetitions.length > 0 && (
            <details className="advanced">
              <summary>Patterns across the book</summary>
              <div className="stack">{session.letter.repetitions.map((r, i) => <div key={i}>
                <strong>{r.move}</strong><p>{r.advice}</p><p className="muted">{r.scenes.map(sceneName).join(' / ')}</p>
              </div>)}</div>
            </details>
          )}
          {session.letter.decisions.length > 0 && <div><strong>For you to decide</strong>{session.letter.decisions.map((d, i) => <p key={i}>{d}</p>)}</div>}
          {session.letter.proposals.length === 0 && <p>No eligible changes. The manuscript is unchanged.</p>}
          {session.letter.proposals.map((p, i) => (
            <div className="editor-proposal stack" key={i}>
              <label className="row"><input type="checkbox" checked={selected.includes(i)} disabled={working} onChange={() => choose(i)} /><strong>{p.title}</strong></label>
              <div><p>{p.problem}</p><p>{p.solution}</p></div>
              <p className="muted">At risk · {p.tradeoff}</p>
              {p.changes.map((c) => (
                <details key={c.scene} className="advanced">
                  <summary>{sceneName(c.scene)}</summary>
                  <div className="stack">
                    {session.passages ? session.passages.filter((e) => e.scene === c.scene).map((e) => (
                      <div key={e.id} className="stack">
                        <p>{e.reason}</p>
                        <ProseDiff before={e.original} after={e.replace} />
                      </div>
                    )) : <>
                      <p className="serif">“{c.evidence}”</p><p>{c.change}</p>
                      <p><strong>Make space</strong> · {c.cut}</p><p><strong>Keep</strong> · <span className="serif">“{c.keep}”</span></p>
                    </>}
                  </div>
                </details>
              ))}
            </div>
          ))}
          {session.letter.proposals.length > 0 && (
            <>
              {!session.passages && <Field label="Your instructions for the selected changes">
                <textarea className="textarea" rows={2} maxLength={3000} disabled={working} value={notes} onChange={(e) => { setNotes(e.target.value); setAck(false); }} />
              </Field>}
              <div className="btn-row">
                <Button icon={<BookOpenCheck />} disabled={working || !chosen.length || !needsPreview || session.spent >= session.options.budgetUSD} onClick={generate}>Preview {plural(chosen.length, 'scene')}</Button>
                <span className="muted">Linked changes stay together.</span>
              </div>
            </>
          )}
        </>
      )}
      {working && <Working job={running} fallback="Preparing the second draft" />}
      <StepError path="/editor/plan" hidden={working || !!session} />
      <StepError path="/editor/preview" hidden={working || !session} />
      {preview && review && !needsPreview && (
        <div className="stack editor-proposal">
          <h3>Preview</h3>
          <p>{review.effect}</p>
          {review.remaining.map((r, i) => <p className="muted" key={i}>{r}</p>)}
          {preview.edits.map((e) => (
            <details key={e.scene} className="advanced">
              <summary>{sceneName(e.scene)} · {e.after.summary}</summary>
              <div className="stack">
                <p><strong>Outcome</strong> · {e.after.outcome}</p>
                {e.impacts.length > 0 && (
                  <details className="advanced">
                    <summary>Check connected scenes ({e.impacts.length})</summary>
                    <div className="stack">{e.impacts.map((i) => <div key={i.scene}>
                      <strong>{sceneName(i.scene)}{i.conflict && ' · Locked'}</strong>
                      {i.reasons.map((r) => <p key={r}>{r}</p>)}
                    </div>)}</div>
                  </details>
                )}
                <ProseDiff before={e.before} after={e.after.prose} />
                <details className="advanced"><summary>Read both scenes in full</summary>
                  <div className="grid-2"><strong>Original</strong><strong>Preview</strong></div>
                  <ProseSideBySide before={e.before} after={e.after.prose} /></details>
              </div>
            </details>
          ))}
          {preview.blockers.map((b, i) => <p role="alert" key={i}><strong>Cannot save</strong> · {b}</p>)}
          {warnings.map((w, i) => <p key={i}><strong>Check</strong> · {w}</p>)}
          {warnings.length > 0 && <label className="row"><input type="checkbox" checked={ack} onChange={() => setAck(!ack)} /> I reviewed these warnings and want to proceed.</label>}
          <div className="btn-row">
            <Button variant="primary" icon={<Check />} disabled={working || !!preview.blockers.length || (!!warnings.length && !ack)} onClick={() => finish(true)}>Save {plural(preview.edits.length, 'scene')}{preview.edits.length > 1 ? ' together' : ''}</Button>
            <Button disabled={working || !!preview.blockers.length} onClick={exportPanel}>Export blind reader copies</Button>
            <span className="muted">Undo the whole change in History.</span>
          </div>
        </div>
      )}
    </section>
  );
}
