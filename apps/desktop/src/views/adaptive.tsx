import { useEffect, useState } from 'react';
import { BookOpen, Check, History, PenLine } from 'lucide-react';
import type { AdaptiveSettings, adaptiveStatus } from '@quillgon/core';
import { Badge, Button, Field, Segmented, Working } from '../components/ui';
import { useConfirm } from '../components/confirm';
import { DraftReading } from './draft-reading';
import { useDraft } from '../hooks/use-draft';
import { get, post, put } from '../lib/api';
import { useApp } from '../lib/app';
import { useResumable } from '../lib/jobs';
import { useUnsavedChanges } from '../lib/unsaved';
import { money, plural } from '../lib/util';

type Status = ReturnType<typeof adaptiveStatus>;
const editable = (s: AdaptiveSettings) => ({ ...s, story_note: s.story_note ?? '', budget_usd: String(s.budget_usd) });
type Options = ReturnType<typeof editable>;

export function AdaptiveSettingsView() {
  const { project, fail, jobs } = useApp();
  const branch = project?.branches.current;
  const [status, update] = useState<Status>();
  const [error, setError] = useState('');
  useEffect(() => {
    let current = true;
    get<Status>('/adaptive').then((data) => {
      if (current) { update(data); setError(''); }
    }, (e: Error) => {
      if (current) { setError(e.message); fail('Could not load adaptive writing')(e); }
    });
    return () => { current = false; };
  }, [project?.dir, branch, project?.totals.words, jobs.length, fail]);
  if (!status || error) return <p className="muted">{error || 'Reading the project’s writing settings…'}</p>;
  return <Settings key={JSON.stringify([project?.dir, branch])} status={status} update={update} />;
}

function Settings({ status, update }: { status: Status; update: (s: Status) => void }) {
  const { project, jobs, refresh, go, toast, markSaved, fail } = useApp();
  const p = project!;
  const initial = editable(status.settings);
  const { value: options, dirty, reset, set } = useDraft<Options>(initial);
  const [saving, setSaving] = useState(false);
  const valid = options.budget_usd.trim() && Number.isFinite(+options.budget_usd) && +options.budget_usd >= 0 && +options.budget_usd <= 100;
  const busy = saving || jobs.length > 0;
  const editingNote = options.story_note !== initial.story_note;
  const direct = !!options.form && !p.life && !p.film;
  const [premise, setPremise] = useState('');
  useUnsavedChanges(dirty, 'adaptive writing settings');
  useUnsavedChanges(!!premise.trim() && !p.intent.premise.trim(), 'story idea');
  const save = async () => {
    setSaving(true);
    try {
      const saved = await put<Status>('/adaptive', { ...options, budget_usd: +options.budget_usd });
      update(saved);
      set(editable(saved.settings));
      markSaved();
      await refresh();
      if (status.settings.enabled !== saved.settings.enabled) {
        toast({ kind: 'success', message: saved.settings.enabled ? 'Adaptive writing saved' : 'Standard writing restored' });
      }
    } catch (e) { fail('Could not save adaptive writing')(e); }
    finally { setSaving(false); }
  };
  const choice = (key: 'explore' | 'reader' | 'sequences' | 'preserve' | 'length', title: string, note: string) => (
    <label className="film-check">
      <input type="checkbox" checked={options[key]} onChange={(e) => set({ ...options, [key]: e.target.checked })} />
      <span>{title}<small className="muted">{note}</small></span>
    </label>
  );
  return (
    <div className="stack lg adaptive">
      <section className="card stack lg">
        <div className="row wrap">
          <h2>Adaptive writing</h2>
          <Badge kind="accent">Experimental</Badge>
        </div>
        <p className="muted">{p.life
          ? 'Try different ways into a chapter using recorded words. Interview permissions and chapter approvals still apply.'
          : p.film ? 'Let Quillgon reconsider its own plans as it writes. Your brief, existing pages, pinned events and locks stay in place.'
          : 'Start with a plan or let the writer find the story on the page. You can go back to a saved version at any time.'}</p>
        {status.historyWarning && <p role="alert">{status.historyWarning}</p>}
        {status.spent === null && <p role="alert">The local spending record is unreadable. Extra calls are paused. Switch to Standard to keep writing.</p>}
        <fieldset className="stack lg" disabled={busy}>
          <div className="row wrap">
            <Segmented value={options.enabled ? 'on' : 'off'} options={[{ value: 'off', label: 'Standard' }, { value: 'on', label: 'Adaptive' }]}
              onChange={(v) => set({ ...options, enabled: v === 'on' })} />
            <span className="muted">For this project only</span>
          </div>
          {options.enabled && <>
            {!p.life && !p.film && <Field label="Draft method" hint={status.started ? 'To try another method, open a saved version from before the draft.' :
              editingNote ? 'Save or cancel the story note before changing methods.' :
              direct ? 'Only your brief and the manuscript go to the writer. No word quota, automatic line edits or story map.' :
                'Quillgon proposes a structure, drafts scenes and checks how they fit together.'}>
              <select className="input" value={options.form || 'planned'} disabled={status.started || editingNote}
                onChange={(e) => set({ ...options, form: e.target.value === 'planned' ? null : e.target.value as Options['form'] })}>
                <option value="planned">Plan first</option>
                <option value="story">Short story · one sitting</option>
                <option value="novella">Novella · chapter by chapter</option>
                <option value="novel">Novel · chapter by chapter</option>
              </select>
            </Field>}
            {direct && options.form === 'story' && (!status.started || !!options.story_note) && <div className="stack">
              <Field label="Story note (optional)" hint={status.started
                ? 'This note went to the writer with the original brief.'
                : 'Give the writer a little direction or leave this blank. The note applies only to this short story.'}>
                <textarea className="input" rows={3} value={options.story_note ?? ''} disabled={status.started}
                  onChange={(e) => set({ ...options, story_note: e.target.value })} />
              </Field>
              {!status.started && <div className="row wrap">
                {options.story_note ? <Button size="sm" variant="ghost" onClick={() => set({ ...options, story_note: '' })}>Clear note</Button> :
                  status.characterNote && <Button size="sm" onClick={() => set({ ...options, story_note: status.characterNote! })}>Try a character note</Button>}
              </div>}
            </div>}
            {!direct && <>
            {choice('explore', p.life ? 'Try two ways to open a chapter' : 'Try two voices before planning',
              p.life ? 'Compare arrangements of the speaker’s own on-record words.' : 'Read a quiet moment and a demanding one in each voice. An existing voice choice takes priority.')}
            {choice('reader', 'Read without the outline', p.life
              ? 'Check the rhythm of earlier eligible chapters.' : 'Give the next writer one reaction to the pages so far. A reader’s guess remains a guess.')}
            {!p.life && <>
              {choice('sequences', 'Try a different choice across two scenes',
                'At selected turns, write through the consequence. Compare both readings in both orders and check the winner against the story.')}
              {!p.film && choice('length', 'Aim for a word count',
                'Use the planned size as a rough guide for each scene. Leave off to let each scene find its own length.')}
              {choice('preserve', 'Protect distinctive writing', p.film
                ? 'Keep a standout line or action through automatic dialogue edits.' : 'Protect individual passages and compare a promising departure with its proposed correction.')}
            </>}
            </>}
            <Field label={direct ? 'Writing allowance (USD)' : 'Allowance for extra calls (USD)'} hint={direct
              ? 'Covers direct drafting across versions in this folder. The writer pauses before a chapter that may exceed the balance. Other tools cost extra.'
              : 'Across all versions in this project folder. Ordinary drafting costs are separate. Estimates use your model prices.'}>
              <input type="number" className="input" style={{ maxWidth: 140 }} min={0} max={100} step="0.25" value={options.budget_usd}
                onChange={(e) => set({ ...options, budget_usd: e.target.value })} aria-invalid={!valid} />
            </Field>
            {p.mode !== 'offline' && Object.values(p.book.models).some((m) => m?.provider === 'codex') &&
              <p className="muted">Codex uses your subscription quota. The dollar allowance only tracks metered calls. Set it to zero to pause {direct ? 'direct writing' : 'extra calls'}.</p>}
            {!valid ? <p role="alert">Enter an amount between $0 and $100.</p> :
              status.spent !== null && <p className="muted">{p.mode === 'offline' ? 'Practice mode uses placeholders and makes no AI calls.' :
                money(status.spent) + ' used or reserved · ' + money(Math.max(0, +options.budget_usd - status.spent)) + (direct ? ' left for writing.' : ' left. When a comparison won’t fit, the first draft stays.')}</p>}
          </>}
          {dirty && <>
            {!options.enabled ? <p className="muted">Switching back keeps your pages and applies standard writing to future work.</p> :
              !status.settings.enabled && <p className="muted">Quillgon will save this version in What-ifs before turning on adaptive writing. No drafting starts yet.</p>}
            <div className="row wrap">
              <Button variant="primary" icon={<Check />} disabled={!valid || busy || (options.enabled && (!!status.historyWarning || status.spent === null))} onClick={save}>{saving ? 'Saving…' : options.enabled
                ? status.settings.enabled ? 'Save changes' : 'Save version and enable' : 'Use standard writing'}</Button>
              <Button variant="ghost" onClick={reset}>Cancel</Button>
            </div>
          </>}
        </fieldset>
        {!options.enabled && !dirty && <p className="muted">Switch to Adaptive to review the options and set an allowance. The model choices stay the same.</p>}
      </section>
      {status.settings.enabled && !dirty && !p.life && !status.historyWarning && status.spent !== null && <Draft status={status} premise={premise} setPremise={setPremise} />}
      {!dirty && !p.life && (p.film ? p.film.complete : p.book.stage === 'complete') && <DraftReading />}
      {(status.checkpoint || !!status.decisions.length) && <section className="card stack">
        <div className="row wrap">
          <h3>Writing history</h3>
          <Button size="sm" icon={<History />} onClick={() => go('history')}>Browse versions</Button>
        </div>
        {status.checkpoint && p.branches.all.includes(status.checkpoint) &&
          <p className="muted">Choose <strong>{status.checkpoint}</strong> in What-ifs to open a fresh copy of the version before this experiment.</p>}
        {status.voice && <p>{status.voice}</p>}
        {!!status.examples?.length && <details className="more">
          <summary>What stood out in the voice trial</summary>
          <p className="muted">These lines illustrate the selected approach. The events stay out of the story plan.</p>
          {status.examples.map((s) => <blockquote key={s}>{s}</blockquote>)}
        </details>}
        {!p.life && !!status.readings.length && <details className="more">
          <summary>Reading without the plan</summary>
          <p className="muted">An AI reader’s reactions to the current pages. These are impressions and may be wrong.</p>
          {status.readings.map((r) => <article key={r.source} className="stack">
            <strong>Through {r.through}{r.anchor && r.anchor !== r.through ? ' · passage from ' + r.anchor : ''}</strong>
            <blockquote>{r.passage}</blockquote>
            {r.strength && <p>{r.strength}</p>}
            {r.impression && <p>{r.impression}</p>}
            {r.expectation && <p><strong>Anticipation</strong> · {r.expectation}</p>}
            {r.drift && <p><strong>Where attention slipped</strong> · {r.drift}</p>}
            {!!r.questions.length && <details className="more">
              <summary>Planning questions about this scene</summary>
              <p className="muted">The reader never saw these questions. A reaction alone can’t settle them.</p>
              {r.questions.map((q, i) => <p key={i}>{q}</p>)}
            </details>}
          </article>)}
        </details>}
        {!!status.decisions.length && <details className="more"><summary>{plural(status.decisions.length, 'decision')} during writing</summary>
          <div className="stack">{[...status.decisions].reverse().map((d, i) => (
            <article className="stack" key={i}>
              <strong>{step[d.step]} · {outcome[d.result] ?? d.result} {d.scenes.join(', ')}</strong>
              {d.firstTake && p.branches.all.includes(d.firstTake) && <p className="muted">Choose <strong>{d.firstTake}</strong> in What-ifs to open a copy of the first take.</p>}
              {d.protected && <blockquote>{d.protected}</blockquote>}
              {d.reasons.map((r, j) => <p key={j} className="muted">{r}</p>)}
            </article>
          ))}</div>
        </details>}
      </section>}
    </div>
  );
}

const step = { reader: 'First impression', plan: 'Plan', voice: 'Voice', departure: 'Discovery', sequence: 'Linked scenes', preserve: 'Line edit', testimony: 'Character knowledge' };
const outcome: Record<string, string> = {
  a: 'First choice', b: 'Second choice', neither: 'Both fell short', tie: 'No clear winner', original: 'Kept the first version',
  alternate: 'Chose the alternative', reconsidered: 'Chose the second attempt', blocked: 'Kept the safer version',
  skipped: 'Allowance reached', interrupted: 'Interrupted', read: 'Read through', ignored: 'Unverified passage',
  questions: 'Open questions', adapted: 'Changed the plan', repair: 'Kept the correction', changed: 'Changed the plan',
};

function Draft({ status, premise, setPremise }: { status: Status; premise: string; setPremise: (value: string) => void }) {
  const { project, job, refresh, jobs, toast, go, fail } = useApp();
  const p = project!;
  const confirm = useConfirm();
  const [starting, setStarting] = useState(false);
  const running = useResumable('/adaptive/draft', undefined, () => void refresh());
  const entered = !p.intent.premise.trim();
  const complete = p.film ? p.film.complete : p.book.stage === 'complete';
  const form = status.settings.form;
  const start = async () => {
    const approved = await confirm({ title: 'Write a first draft?',
      message: (form
        ? 'Quillgon will write the ' + form + ' directly from your brief' + (form === 'story' ? ' in one pass. ' : ' and previous chapters. You can stop between chapters. ')
        : 'Quillgon will take the first proposed structure and scene plans, review them and draft the unwritten scenes. ') +
        (p.mode === 'offline' ? 'Practice mode uses placeholders.' : form
          ? money(status.remaining) + ' remains for direct writing at your model prices. Codex uses subscription quota.'
          : 'Allow about ' + money(p.estimate.total_usd) + ' for drafting, plus up to ' + money(status.remaining) + ' for extra calls. Actual costs vary.'),
      confirmLabel: 'Start writing' });
    if (!approved) return;
    setStarting(true);
    try {
      const r = await job('/adaptive/draft', { confirm: true, ...(entered ? { premise: premise.trim() } : {}) }, 'First draft');
      await refresh();
      if (r.pause) toast({ kind: 'info', message: 'Draft paused', detail: r.pause === 'budget'
        ? 'The next part could exceed the allowance. Check your prices and balance before resuming.' : 'Your chapters are saved. Resume when ready.' });
      else toast({ kind: 'success', message: 'Draft saved', detail: plural(r.words, 'word') });
    } catch { /* the job reports its own errors */ }
    finally { setStarting(false); }
  };
  const another = async () => {
    const ok = await confirm({ title: 'Try the same brief again?',
      message: 'Your finished draft stays in “' + p.branches.current + '”. A new what-if will open with the original brief and settings. Check the model and allowance before writing. Previous spending still counts. No writing starts yet.',
      confirmLabel: 'Open original brief' });
    if (!ok) return;
    setStarting(true);
    try {
      const opened = await post<{ from: string }>('/adaptive/another', { confirm: true });
      await refresh();
      toast({ kind: 'success', message: 'Original brief opened', detail: 'Return to “' + opened.from + '” in What-ifs.' });
    } catch (e) { fail('Could not open the original brief')(e); }
    finally { setStarting(false); }
  };
  if (complete) return <div className="row wrap">
    <Button icon={<BookOpen />} onClick={() => go(p.film ? 'reader' : 'outline')}>Open the draft</Button>
    {form && status.direct && <Button onClick={another} disabled={starting || !!jobs.length}>Try another draft</Button>}
  </div>;
  if (p.film) return <Button onClick={() => go('dashboard')}>Continue with the film brief</Button>;
  if (running) return <Working job={running} />;
  if (!status.started && (p.structure.acts.length || p.characters.length || p.threads.length || p.plotPoints.some((v) => !v.locked))) {
    return <Button onClick={() => go('build')}>Continue your plan in Story planning</Button>;
  }
  return (
    <section className="card stack lg">
      <div className="row wrap"><h3>First draft</h3><Badge>{form || (status.settings.length ? plural(p.book.target_words, 'word') : 'Flexible length')}</Badge></div>
      {entered ? <Field label="Story idea"><textarea className="input" rows={4} value={premise} onChange={(e) => setPremise(e.target.value)} /></Field> :
        <p>{p.intent.premise}</p>}
      <p className="muted">{form === 'story' ? 'Write a complete story in one pass. You can edit the finished pages afterwards.' :
        form ? 'Write from the brief and the pages so far. Each chapter is saved before the next begins. The writer decides where the book ends.' :
          'Let Quillgon choose a plan and draft the book from this brief. You can stop between steps or use Story planning to make the choices yourself.'}</p>
      {form && status.remaining <= 0 && <p role="alert">Set a positive writing allowance to draft.</p>}
      <div className="row wrap">
        <Button variant="primary" icon={<PenLine />} onClick={start} disabled={starting || !!jobs.length || (!!form && status.remaining <= 0) || (entered && !premise.trim())}>{status.started ? 'Resume first draft' : 'Draft from brief'}</Button>
        {!form && <Button variant="ghost" onClick={() => go('build')}>Open story planning</Button>}
      </div>
    </section>
  );
}
