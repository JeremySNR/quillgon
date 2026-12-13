import { useCallback, useEffect, useState } from 'react';
import { ArrowRight, BookOpen, ChevronDown, ChevronRight, GitBranch } from 'lucide-react';
import type { EndingMenu, EndingSelection, StructuralSession } from '@quillgon/core';
import { Button, Field, Segmented, Working } from '../components/ui';
import { useConfirm } from '../components/confirm';
import { ProseDiff } from '../components/diff';
import { StepError } from '../components/step-error';
import { get, post } from '../lib/api';
import { useApp } from '../lib/app';
import { useResumable } from '../lib/jobs';
import { plural } from '../lib/util';

export function StructuralDraft({ onSaved }: { onSaved: () => void }) {
  const { project: p, refresh, job, toast } = useApp();
  const confirm = useConfirm();
  const [open, setOpen] = useState(false);
  const [menu, setMenu] = useState<EndingMenu>();
  const [s, setSession] = useState<StructuralSession | null>();
  const [focus, setFocus] = useState('');
  const [budget, setBudget] = useState('3');
  const [scenes, setScenes] = useState('6');
  const [polish, setPolish] = useState(true);
  const [notes, setNotes] = useState('');
  const [start, setStart] = useState('');
  const [ack, setAck] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [books, setBooks] = useState<{ original: string; alternative: string }>();
  const [side, setSide] = useState<'original' | 'alternative'>('alternative');
  const show = useCallback((session: StructuralSession | null) => {
    setSession(session);
    setMenu(undefined);
    if (session) setOpen(true);
    setNotes(session?.work?.notes ?? session?.preview?.notes ?? '');
    const conflicts = session?.preview?.review.conflicts ?? [];
    const pages = session?.preview?.pages ?? [];
    setStart(pages.find((page) => conflicts.some((c) => c.scene === page.scene))?.scene ?? pages[0]?.scene ?? '');
    setBooks(undefined);
    setAck(false);
  }, []);
  const load = useCallback(async () => {
    try { show(await get<StructuralSession | null>('/reshape')); }
    catch (err) { setError((err as Error).message); }
  }, [show]);
  useEffect(() => { void load(); }, [load]);
  const planning = useResumable('/reshape/plan', undefined, load);
  const drafting = useResumable('/reshape/preview', undefined, load);
  const reading = useResumable('/reshape/compare', undefined, load);
  const inspecting = useResumable('/reshape/inspect', undefined, load);
  const running = planning ?? drafting ?? reading ?? inspecting;
  const working = busy || !!running;
  const plan = s?.plan;
  const preview = s?.preview;
  const current = !!preview && preview.notes === notes && !s?.work;
  const canSpend = !s || s.spent < s.options.budgetUSD;
  const risks = [...(preview?.review.risks ?? []), ...(preview?.warnings ?? [])];
  const valid = +budget >= .01 && +budget <= 100 && (!!menu || (+scenes >= 1 && +scenes <= 100 && Number.isInteger(+scenes)));
  const changed = plan && (plan.writes.length || plan.cuts.length || plan.placements.length);
  const sceneTitle = (id: string) => plan?.writes.find((w) => w.scene === id)?.title || p?.scenes.find((e) => e.id === id)?.card.title || id;
  const ending = async (choice?: EndingSelection) => {
    setBusy(true);
    setError('');
    try {
      if (!choice) setMenu(await get<EndingMenu>('/reshape/endings'));
      else show(await post<StructuralSession>('/reshape/ending', { choice, budgetUSD: +budget }));
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  };
  const run = async (action: 'plan' | 'preview' | 'inspect' | 'compare' | 'pages' | 'panel' | 'discard' | 'accept', from?: string) => {
    if (action === 'discard' && !await confirm({
      title: 'Discard the structural proposal?', message: 'Any preview and model comparisons will go with it. Your manuscript and recorded costs stay as they are.', confirmLabel: 'Discard proposal',
    })) return;
    setBusy(true);
    setError('');
    const url = '/reshape/' + action;
    const ids = { id: s?.id, previewId: preview?.id };
    try {
      if (action === 'pages') setBooks(await post(url, ids));
      else if (action === 'panel') {
        const { dir } = await post<{ dir: string }>(url, ids);
        toast({ kind: 'success', message: 'Five private reader files saved', detail: dir });
      } else if (action === 'accept' || action === 'discard') {
        await post(url, { ...ids, acknowledge: ack });
        show(null);
        setOpen(false);
        await refresh();
        if (action === 'accept') {
          onSaved();
          toast({ kind: 'success', message: 'Structural draft saved', detail: 'Cut scenes are in the book’s cuts folder.' });
        }
      } else {
        const options = s ? { ...ids, notes, from } : { focus, maxScenes: +scenes, polish, budgetUSD: +budget };
        show(await job<StructuralSession>(url, options, action === 'compare' ? 'Comparing both books' : 'Structural revision'));
      }
    } catch (e) {
      if (['plan', 'preview', 'inspect', 'compare'].includes(action)) await load();
      else setError((e as Error).message);
    } finally { setBusy(false); }
  };
  return <section aria-label="Structural alternative" className="card stack novel-work">
    <div className="row wrap">
      <GitBranch size={18} /><h3 className="grow">Structural alternative</h3>
      {s && <span className="muted num">About ${s.spent.toFixed(3)} of ${s.options.budgetUSD.toFixed(2)}</span>}
      <Button variant="ghost" icon={open ? <ChevronDown /> : <ChevronRight />} disabled={working} aria-expanded={open}
        onClick={() => setOpen(!open)}>{open ? 'Close' : s ? 'Review alternative' : 'Explore a different structure'}</Button>
    </div>
    <p className="muted">Try a different course of events. The editor can move or cut scenes, add chapters, shift the viewpoint or rethink the ending within your brief. The original stays in place until you save.</p>
    {(open || running) && <>
      {s === null && <>
        {!menu && <Field label="What might change this book?" hint="Optional. Describe a doubt about the book or a possibility you would like to try.">
          <textarea className="textarea" rows={3} maxLength={2000} disabled={working} value={focus} onChange={(e) => setFocus(e.target.value)} />
        </Field>}
        <div className="grid-2">
          {!menu && <Field label="Maximum scenes to change" hint="Includes moves, cuts and additions.">
            <input className="input num" type="number" min={1} max={100} value={scenes} disabled={working} onChange={(e) => setScenes(e.target.value)} />
          </Field>}
          <Field label="Total limit (USD)" hint="Includes the plan, previews and model comparisons.">
            <input className="input num" type="number" min={.01} max={100} step={.01} value={budget} disabled={working} onChange={(e) => setBudget(e.target.value)} />
          </Field>
        </div>
        {!menu && <label className="row"><input type="checkbox" disabled={working} checked={polish} onChange={(e) => setPolish(e.target.checked)} />Line edit new pages before checking continuity</label>}
        <p className="muted">{p?.mode === 'offline' ? 'Practice mode demonstrates the steps with placeholder pages.' :
          'The complete book and story records go to your configured models. The local limit relies on your prices under AI and cost. Each preview reads the alternative in full.'}</p>
        {menu ? <ClosingLines menu={menu} choose={ending} cancel={() => { setMenu(undefined); setError(''); }} disabled={working || !valid} /> :
          <div className="btn-row">
            <Button disabled={!valid || working} onClick={() => run('plan')}>Propose a new structure</Button>
            <Button disabled={working} onClick={() => ending()}>Try a shorter ending</Button>
          </div>}
      </>}
      {s && !plan && !working && <div className="btn-row">
        <Button disabled={!canSpend} onClick={() => run('plan')}>Retry structural plan</Button>
        <span className="muted">The previous attempt did not finish. Retrying can incur another charge.</span>
      </div>}
      {s && plan && <>
        <div className="editor-strength">
          <strong>{s.ending ? 'Where the cut starts' : 'What the pages revealed'}</strong>
          <p>{plan.discovery}</p>
          <p className="serif">“{plan.evidence.quote}”</p>
          <span className="muted">{sceneTitle(plan.evidence.scene)}</span>
        </div>
        <div className="stack">
          <strong>What would change</strong><p>{plan.proposal}</p>
          <p className="muted">At risk · {plan.tradeoff}</p>
          <p>Keep in {sceneTitle(plan.protect.scene)} · <span className="serif">“{plan.protect.quote}”</span></p>
        </div>
        {plan.cuts.map((cut) => <div className="editor-proposal" key={cut.scene}>
          <strong>Cut · {sceneTitle(cut.scene)}</strong><p>{cut.reason}</p>
          {cut.into && <p className="muted">Transfer its commitments to {sceneTitle(cut.into)}</p>}
        </div>)}
        {plan.placements.map((m) => <div className="editor-proposal" key={m.scene}>
          <strong>{p?.scenes.some((e) => e.id === m.scene) ? 'Move' : 'Add'} · {sceneTitle(m.scene)} {m.side} {sceneTitle(m.anchor)}</strong>
          {m.chapter && <p>New chapter · {m.chapter}</p>}<p>{m.reason}</p>
        </div>)}
        {plan.people.map((c) => <p key={c.id}>New character · <strong>{c.name}</strong> · {c.role} · {c.want}</p>)}
        {plan.places.map((l) => <p key={l.id}>New location · {l.name}</p>)}
        {plan.turns.map((t) => <p key={t.id}>Revised event · {t.id} · {t.description}</p>)}
        {!!plan.retire.length && <p className="novel-risk">Retire facts · {plan.retire.join(', ')}</p>}
        {!!changed && !s.ending && <details className="advanced">
          <summary>Proposed chapter order and writing instructions</summary>
          <div className="stack">
            {s.outline?.map((ch, index) => <div key={ch.chapter}><strong>{index + 1}. {ch.title || ch.chapter}</strong>
              {ch.scenes.map((id) => {
                const w = plan.writes.find((task) => task.scene === id);
                return <div key={id}><p>{sceneTitle(id)} {w && <span className="muted">· {w.pov} · {w.words} words</span>}</p>
                  {w && <div className="editor-strength"><p>{w.change}</p><p>{w.outcome}</p></div>}</div>;
              })}
            </div>)}
          </div>
        </details>}
        {!changed ? <p>The editor recommends keeping the current structure.</p> : <>
          {s.ending ? <p className="muted">The preview checks the shorter scene and rereads the novel. No prose will be generated or polished.</p> :
          <Field label="Direction for the alternative" hint="Optional. You can change this between previews.">
            <textarea className="textarea" rows={2} maxLength={3000} disabled={working} value={notes}
              onChange={(e) => { setNotes(e.target.value); setAck(false); setBooks(undefined); }} />
          </Field>}
          {s.work && <p className="muted">Saved {s.work.pages.length} of {plural(plan.writes.length, 'scene')}. Keep the instructions unchanged to reuse them.</p>}
          {!s.ending && preview && !s.work && !!preview.pages.length && <details className="advanced" open={preview.blockers.length > 0 || undefined}>
            <summary>Revise part of the alternative</summary>
            <div className="stack">
              <p className="muted">Keep earlier pages. Redraft your chosen scene and all later writing assignments using the last reading and your direction above. A new whole-book check replaces the previous preview and comparisons.</p>
              <Field label="Start revising at">
                <select className="input" disabled={working} value={start} onChange={(e) => setStart(e.target.value)}>
                  {preview.pages.map((page) => <option key={page.scene} value={page.scene}>{sceneTitle(page.scene)}</option>)}
                </select>
              </Field>
              <div><Button disabled={working || !canSpend || !start} onClick={() => run('preview', start)}>Revise from here</Button></div>
            </div>
          </details>}
          {(!current || (!s.ending && !!preview?.blockers.length)) && <div className="btn-row">
            <Button disabled={working || !canSpend} onClick={() => run('preview')}>
              {s.work && notes === s.work.notes ? 'Resume preview' : preview ? 'Start a fresh preview' : 'Preview alternative'}
            </Button>
            {!s.ending && <span className="muted">{plan.writes.length ? `Draft ${plural(plan.writes.length, 'scene')} and read the new book` : 'Read the new sequence'}</span>}
          </div>}
        </>}
      </>}
      {current && preview && <div className="editor-proposal stack">
        <div className="row wrap"><h3 className="grow">Alternative draft</h3>
          <span className="row num">{preview.originalWords.toLocaleString()} <ArrowRight size={15} /> {preview.words.toLocaleString()} words</span>
        </div>
        <p>{preview.review.effect}</p>
        {preview.pages.map((entry) => <details className="advanced" key={entry.scene}>
          <summary>{sceneTitle(entry.scene)} · {entry.after.summary}</summary>
          <ProseDiff before={entry.before} after={entry.after.prose} />
        </details>)}
        <div className="btn-row">
          <Button icon={<BookOpen />} disabled={working} onClick={() => books ? setBooks(undefined) : run('pages')}>{books ? 'Close manuscripts' : 'Read both manuscripts'}</Button>
          {!preview.blockers.length && <Button disabled={working} onClick={() => run('panel')}>Export whole-book reader copies</Button>}
        </div>
        {books && <>
          <Segmented value={side} options={[{ value: 'original', label: 'Original' }, { value: 'alternative', label: 'Alternative' }]} onChange={setSide} />
          <div className="novel-reading" key={side} tabIndex={0}><article className="novel-pages">{books[side]}</article></div>
        </>}
        {!!preview.blockers.length && <div role="alert" className="novel-error">
          <strong>Resolve before saving</strong>{preview.blockers.map((text, i) => <p key={i}>{text}</p>)}
          {!!preview.questions?.length && <div className="stack">
            <p>Some warnings may describe actions as prior knowledge. A second reading can check those actions once against the same pages. You will see each correction and its evidence before saving.</p>
            <div><Button disabled={working || !canSpend} onClick={() => run('inspect')}>Check actions without rewriting</Button></div>
          </div>}
        </div>}
        {!!risks.length && <div className="novel-risk">
          <strong>Check these consequences</strong>{risks.map((text, i) => <p key={i}>{text}</p>)}
        </div>}
        {!preview.blockers.length && <>
          <div className="editor-proposal stack">
            <strong>Blind comparison</strong>
            <p className="muted">{s?.ending ? 'The reader sees the common text once per reading, then both final pages. The second reading reverses their order.' :
              'One reader model sees both complete books twice, in opposite orders.'} You can also give five people separate private reading copies. Neither step selects the winner for you.</p>
            {preview.readings.length === 2 && preview.readings[0].vote !== preview.readings[1].vote &&
              <p className="novel-risk">No consistent preference. The reader’s choice changed when the order changed.</p>}
            {preview.readings.map((r, i) => <details className="advanced" key={r.first}>
              <summary>Reading {i + 1} · {r.first} first · {r.vote === 'tie' ? 'No preference' : 'Prefers the ' + r.vote}</summary>
              <div className="stack"><p>{r.reason}</p><p>{r.loss}</p><p className="serif">A · “{r.a}”</p><p className="serif">B · “{r.b}”</p></div>
            </details>)}
            {preview.readings.length < 2 && <div><Button disabled={working || !canSpend} onClick={() => run('compare')}>
              {preview.readings.length ? 'Finish comparison' : 'Compare in both orders'}
            </Button></div>}
          </div>
          {!!risks.length && <label className="row"><input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} />I have checked the consequences above.</label>}
          <div className="btn-row">
            <Button variant="primary" disabled={working || (!!risks.length && !ack)} onClick={() => run('accept')}>Save structural draft</Button>
            <span className="muted">All changes stay together. Cut scenes move to the book’s cuts folder.</span>
          </div>
        </>}
      </div>}
      {working && <Working job={running} fallback="Working on the alternative" />}
      {!canSpend && !working && <p className="muted">This proposal has reached its spending limit.</p>}
      {s && <div><Button variant="ghost" disabled={working} onClick={() => run('discard')}>Discard structural proposal</Button></div>}
      {['plan', 'preview', 'inspect', 'compare'].map((path) => <StepError key={path} path={'/reshape/' + path} hidden={working} />)}
    </>}
    {error && <p role="alert" className="novel-error">{error}</p>}
  </section>;
}

function ClosingLines({ menu, choose, cancel, disabled }: {
  menu: EndingMenu; choose: (choice: EndingSelection) => void; cancel: () => void; disabled: boolean;
}) {
  const [key, setKey] = useState(menu.choices[0].id);
  const [outcome, setOutcome] = useState(menu.outcome);
  const [beats, setBeats] = useState(menu.beats.join('\n'));
  const lines = beats.split('\n').map((s) => s.trim()).filter(Boolean);
  const item = menu.choices.find((c) => c.id === key)!;
  const kept = menu.text.slice(0, item.stop).split(/\n\s*\n/).slice(-3).join('\n\n');
  return <div className="stack editor-proposal">
    <h3>Try a shorter ending</h3>
    <p>Choose a line from the last scene. This step is local and free. Only the text after that line will be removed from the alternative.</p>
    <Field label="Stop after this line">
      <select className="input" value={key} onChange={(e) => setKey(e.target.value)}>
        {menu.choices.map((c) => <option key={c.id} value={c.id}>
          {c.line.length > 105 ? '…' + c.line.slice(-103) : c.line} (cut {plural(c.words, 'word')})
        </option>)}
      </select>
    </Field>
    <div className="novel-reading" tabIndex={0}><article className="novel-pages">
      {kept.length > 500 ? '… ' + kept.slice(-500).replace(/^\S+\s+/, '') : kept}
    </article></div>
    <div className="novel-risk"><strong>Would remove {plural(item.words, 'word')}</strong>
      <p style={{ whiteSpace: 'pre-wrap' }}>{menu.text.slice(item.stop).trim()}</p>
    </div>
    <p className="muted">Check the scene plan below. Remove any events that no longer happen. Leave a blank field to use the current plan.</p>
    <Field label="Closing scene outcome">
      <textarea className="textarea" rows={2} maxLength={1600} value={outcome} onChange={(e) => setOutcome(e.target.value)} />
    </Field>
    <Field label="Beats to keep" hint="One per line, up to eight">
      <textarea className="textarea" rows={Math.min(8, Math.max(3, lines.length))} value={beats} onChange={(e) => setBeats(e.target.value)} />
    </Field>
    {lines.length > 8 && <p role="alert">Combine the beats into eight lines or fewer.</p>}
    <div className="btn-row">
      <Button disabled={disabled || lines.length > 8} onClick={() => choose({
        id: key, outcome: outcome.trim() || undefined, beats: lines.length ? lines : undefined,
      })}>Prepare this cut</Button>
      <Button variant="ghost" onClick={cancel}>Back to structure</Button>
    </div>
  </div>;
}
