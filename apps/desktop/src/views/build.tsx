import { useEffect, useState } from 'react';
import { ArrowRight, Check, MessageCircleQuestion, Pin, RefreshCw, Sparkles, Wand2, X, PenLine, Telescope, Shuffle, Layers, BookText, Pencil, ScanSearch, Link2 } from 'lucide-react';
import { get, post } from '../lib/api';
import { useApp } from '../lib/app';
import { StepError } from '../components/step-error';
import { useResumable } from '../lib/jobs';
import { useConfirm } from '../components/confirm';
import type { CardsOutput, CritiqueOutput, Intent, InterviewState, StructureOutput } from '../lib/types';
import { cx, plural } from '../lib/util';
import { Badge, Button, Empty, Field, ListEditor, Working, Avatar } from '../components/ui';
import { Stepper, STAGES } from './dashboard';
import { IdeaStep } from './spark';
import { FindingList } from './critique';
import { DiscoveryPanel } from './discovery';

interface PipelineState {
  stage: string;
  interview: InterviewState | null;
  structures: StructureOutput | null;
  structureCritiques: CritiqueOutput[] | null;
  cast: { id: string; name: string; role: string }[] | null;
  cards: Record<string, CardsOutput>;
}

export function Build({ step }: { step?: string }) {
  const { project: p, go, jobs, fail } = useApp();
  const [state, setState] = useState<PipelineState | null>(null);
  const load = () => get<PipelineState>('/pipeline').then(setState, fail('Could not load your story plan'));
  useEffect(() => {
    load();
  }, [p?.book.stage, p?.plotPoints.length, p?.structure]);
  if (!p) return null;
  const stage = p.book.stage;
  const at = STAGES.findIndex((s) => s.id === stage);
  const current = step && STAGES.findIndex((s) => s.id === step) <= at ? step : stage;
  const job = jobs[jobs.length - 1];
  return (
    <div className="page">
      <div className={cx('page-inner', current === 'idea' && 'wide')}>
        <div className="page-head">
          <div>
            <span className="eyebrow">FROM AN IDEA TO A MANUSCRIPT</span><h1>Story planning</h1>
            <p className="sub">Find your premise, shape the story, and bring each scene to life.</p>
          </div>
        </div>
        <Stepper stage={stage} current={current} onPick={(id) => go('build', id)} />
        {!p.life && (current === 'plot-points' || current === 'structure') &&
          <DiscoveryPanel key={p.dir + '-discovery'} step="discovery" canSuggest={!!state && !state.structures && !p.structure.acts.length} />}
        {!p.life && current === 'prose' && p.scenes.length > 1 &&
          <DiscoveryPanel key={p.dir + '-preparation'} step="preparation" />}
        {current === 'idea' && <IdeaStep job={jobs.find((j) => (j.path === '/idea/diverge' || j.path === '/idea/expand') && j.state === 'running')} />}
        {current === 'intent' && <IntentStep state={state} reload={load} job={job} />}
        {current === 'plot-points' && <PlotPointsStep reload={load} job={job} />}
        {current === 'structure' && <StructureStep state={state} reload={load} job={job} />}
        {current === 'cards' && <CardsStep state={state} reload={load} job={job} />}
        {current === 'prose' && <ProseStep job={job} />}
        {current === 'complete' && <ReviewStep />}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ 1. intent

function IntentStep({ state, reload, job: _job }: { state: PipelineState | null; reload: () => void; job: any }) {
  const { project: p, job: run, refresh, toast, go } = useApp();
  const iv = state?.interview;
  const [premise, setPremise] = useState(p!.intent.premise || iv?.premise || '');
  const [answers, setAnswers] = useState<string[]>([]);
  const [draft, setDraft] = useState<Intent | null>(null);
  const [busy, setBusy] = useState(false);
  // The interview carries on if you leave this page; coming back picks it up.
  const running = useResumable('/pipeline/interview', undefined, (j) => {
    const r = j.result as InterviewState | undefined;
    if (r?.intent) setDraft({ ...p!.intent, ...r.intent } as Intent);
    reload();
  });
  const working = busy || !!running;
  useEffect(() => {
    if (iv?.intent) setDraft({ ...p!.intent, ...iv.intent } as Intent);
    else if (p!.intent.approved) setDraft(p!.intent);
  }, [iv]);
  useEffect(() => {
    if (iv?.questions) setAnswers((a) => iv.questions.map((_, i) => a[i] ?? ''));
  }, [iv?.questions]);

  const ask = async (withAnswers: boolean) => {
    setBusy(true);
    try {
      const r = await run<InterviewState>('/pipeline/interview', { premise, answers: withAnswers ? iv!.questions.map((q, i) => ({ question: q, answer: answers[i] ?? '' })) : [] }, 'Interview');
      if (r.intent) setDraft({ ...p!.intent, ...r.intent } as Intent);
      reload();
    } finally {
      setBusy(false);
    }
  };
  const approve = async () => {
    try {
      await post('/pipeline/approve-intent', { intent: draft });
    } catch (e) {
      toast({ kind: 'error', message: 'Book brief not saved', detail: (e as Error).message });
      return;
    }
    toast({ kind: 'success', message: 'Book brief approved', detail: 'Quillgon keeps to it, and to your “Never do” list, in everything it plans and writes.' });
    await refresh();
    go('build', 'plot-points');
  };

  return (
    <div className="stack lg">
      <div className="card">
        <div className="card-head">
          <h3>What is your book?</h3>
        </div>
        <Field label="Premise" hint="A paragraph is plenty. Name the people and the central question.">
          <textarea className="textarea prose" rows={5} value={premise} onChange={(e) => setPremise(e.target.value)} placeholder="Cornwall, 1926. Mara Penrose comes home to bury her father, the harbourmaster, who drowned on a flat-calm night. His tide ledger records a storm that never came…" />
        </Field>
        {!iv?.questions.length && !draft && (
          <div className="btn-row" style={{ marginTop: 16 }}>
            <Button variant="primary" icon={<MessageCircleQuestion />} onClick={() => ask(false)} disabled={!premise.trim() || working}>
              Ask me what you need to know
            </Button>
          </div>
        )}
      </div>
      {working && <Working job={running} fallback="Thinking about what to ask" />}
      <StepError path="/pipeline/interview" hidden={working} retry={() => ask(!!iv?.questions?.length && !draft)} />
      {iv?.questions.length && !draft ? (
        <div className="card">
          <div className="card-head">
            <h3>A few questions</h3>
            <span className="muted">Only what your premise doesn’t already answer.</span>
          </div>
          <div className="stack lg">
            {iv.questions.map((q, i) => (
              <Field key={i} label={<span style={{ color: 'var(--text)', fontSize: 14 }}>{q}</span>}>
                <textarea className="textarea" rows={2} value={answers[i] ?? ''} onChange={(e) => setAnswers(answers.map((a, j) => (j === i ? e.target.value : a)))} />
              </Field>
            ))}
          </div>
          <div className="btn-row" style={{ marginTop: 16 }}>
            <Button variant="primary" icon={<Sparkles />} onClick={() => ask(true)} disabled={working}>
              Draft the book brief
            </Button>
          </div>
        </div>
      ) : null}
      {draft && (
        <div className="card">
          <div className="card-head">
            <h3>Book brief</h3>
            {p!.intent.approved && <Badge kind="success" icon={<Check />}>Approved</Badge>}
          </div>
          <div className="stack lg">
            <Field label="Premise">
              <textarea className="textarea prose" rows={4} value={draft.premise} onChange={(e) => setDraft({ ...draft, premise: e.target.value })} />
            </Field>
            <div className="grid-2">
              <Field label="Tone">
                <textarea className="textarea" rows={2} value={draft.tone} onChange={(e) => setDraft({ ...draft, tone: e.target.value })} />
              </Field>
              <Field label="Ending">
                <textarea className="textarea" rows={2} value={draft.ending_type} onChange={(e) => setDraft({ ...draft, ending_type: e.target.value })} />
              </Field>
            </div>
            <Field label="Themes">
              <ListEditor items={draft.themes} onChange={(themes) => setDraft({ ...draft, themes })} numbered={false} placeholder="Add theme" />
            </Field>
            <Field label="Never do" hint="Things the book must never do. Quillgon is reminded of these every time it plans or writes.">
              <ListEditor items={draft.hard_rules} onChange={(hard_rules) => setDraft({ ...draft, hard_rules })} numbered={false} placeholder="Add something it must never do" />
            </Field>
          </div>
          <div className="btn-row" style={{ marginTop: 20 }}>
            <Button variant="primary" icon={<Check />} onClick={approve}>
              {p!.intent.approved ? 'Save book brief' : 'Approve and continue'}
            </Button>
            {!p!.intent.approved && (
              <Button variant="ghost" icon={<RefreshCw />} onClick={() => setDraft(null)}>
                Start over
              </Button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ 2. plot points

function PlotPointsStep({ reload, job: _job }: { reload: () => void; job: any }) {
  const { project: p, job: run, refresh, go } = useApp();
  const [desc, setDesc] = useState('');
  const [act, setAct] = useState(1);
  const [busy, setBusy] = useState(false);
  const [questions, setQuestions] = useState<string[]>([]);
  const running = useResumable('/pipeline/propose-plot-points', undefined, (j) => (setQuestions((j.result as { needs_decision?: string[] } | undefined)?.needs_decision ?? []), refresh()));
  const working = busy || !!running;
  const pinned = p!.plotPoints.filter((x) => !x.proposed);
  const proposed = p!.plotPoints.filter((x) => x.proposed);
  const pin = async () => {
    if (!desc.trim()) return;
    await post('/pipeline/pin-plot-point', { plotPoint: { description: desc, position: { act } } });
    setDesc('');
    refresh();
  };
  const propose = async () => {
    setBusy(true);
    try {
      const r = await run<{ created: string[]; needs_decision: string[] }>('/pipeline/propose-plot-points', {}, 'Turning points');
      setQuestions(r.needs_decision);
    } finally {
      setBusy(false);
    }
  };
  const finish = async () => {
    await post('/pipeline/finish-plot-points');
    await refresh();
    reload();
    go('build', 'structure');
  };
  const byAct = (list: typeof pinned) => [...list].sort((a, b) => (a.position.act ?? 9) - (b.position.act ?? 9));
  return (
    <div className="stack lg">
      <div className="card">
        <div className="card-head">
          <h3>Pin what must happen</h3>
          {!proposed.length && pinned.every((pp) => pp.locked) && <Button size="sm" onClick={() => go('settings', 'adaptive')}>{p!.book.adaptive?.enabled ? 'Draft from brief' : 'Try adaptive writing'}</Button>}
          <span className="muted">Fixed events. Quillgon plans around them and never moves them.</span>
        </div>
        <div className="row" style={{ alignItems: 'flex-end' }}>
          <Field label="Event">
            <input className="input" style={{ width: 520, maxWidth: '100%' }} value={desc} onChange={(e) => setDesc(e.target.value)} placeholder="Jory confesses he wrote the storm into the ledger" onKeyDown={(e) => e.key === 'Enter' && pin()} />
          </Field>
          <Field label="Act">
            <select className="select" value={act} onChange={(e) => setAct(Number(e.target.value))} style={{ width: 90 }}>
              {[1, 2, 3, 4].map((n) => (
                <option key={n}>{n}</option>
              ))}
            </select>
          </Field>
          <Button icon={<Pin />} onClick={pin} disabled={!desc.trim()}>
            Pin
          </Button>
        </div>
        {pinned.length > 0 && (
          <div className="list" style={{ marginTop: 16 }}>
            {byAct(pinned).map((pp) => (
              <div key={pp.id} className="list-item" style={{ cursor: 'default' }}>
                <Badge kind={pp.locked ? 'accent' : 'outline'}>Act {pp.position.act ?? '?'}</Badge>
                <span className="grow">
                  <div className="primary-text" style={{ fontWeight: 400, whiteSpace: 'normal' }}>{pp.description}</div>
                </span>
                {pp.locked && <Pin size={14} className="faint" />}
              </div>
            ))}
          </div>
        )}
      </div>
      {working && <Working job={running} fallback="Working out the turning points" />}
      <StepError path="/pipeline/propose-plot-points" hidden={working} retry={propose} />
      {questions.length > 0 && (
        <div className="card stack">
          <div className="card-head">
            <h3>Questions for you</h3>
            <span className="muted">Quillgon made its best guess on each of these. Change the turning points below if it guessed wrong.</span>
          </div>
          <ul className="plain-list">
            {questions.map((q, i) => (
              <li key={i}>{q}</li>
            ))}
          </ul>
          <div className="btn-row">
            <Button size="sm" variant="ghost" onClick={() => setQuestions([])}>Got it</Button>
          </div>
        </div>
      )}
      {proposed.length > 0 ? (
        <div className="card">
          <div className="card-head">
            <h3>Proposed turning points</h3>
            <span className="muted">Accept, edit or reject each one.</span>
          </div>
          <div className="stack">
            {byAct(proposed).map((pp) => (
              <ProposedPoint key={pp.id} pp={pp} />
            ))}
          </div>
        </div>
      ) : (
        <div className="btn-row">
          <Button variant="primary" icon={<Sparkles />} onClick={propose} disabled={working}>
            {pinned.length ? 'Propose the turning points between these' : 'Propose turning points'}
          </Button>
        </div>
      )}
      {pinned.length > 0 && !proposed.length && (
        <div className="btn-row">
          <Button variant="primary" icon={<ArrowRight />} onClick={finish}>
            Continue to structure
          </Button>
          <Button variant="ghost" icon={<Sparkles />} onClick={propose} disabled={working}>
            Propose more
          </Button>
        </div>
      )}
    </div>
  );
}

function ProposedPoint({ pp }: { pp: { id: string; title: string; description: string; position: { act?: number } } }) {
  const { refresh } = useApp();
  const [edit, setEdit] = useState(false);
  const [text, setText] = useState(pp.description);
  return (
    <div className="row" style={{ alignItems: 'flex-start', padding: '10px 4px', borderBottom: '1px solid var(--border)' }}>
      <Badge kind="outline">Act {pp.position.act ?? '?'}</Badge>
      <div className="grow">
        {pp.title && <div style={{ fontWeight: 600 }}>{pp.title}</div>}
        {edit ? <textarea className="textarea" value={text} onChange={(e) => setText(e.target.value)} rows={2} /> : <div className="muted" style={{ lineHeight: 1.5 }}>{pp.description}</div>}
      </div>
      <Button size="sm" variant="success" icon={<Check />} onClick={() => post('/pipeline/accept-plot-point', { id: pp.id, edits: edit ? { description: text } : {} }).then(refresh)}>
        Accept
      </Button>
      {!edit && <Button size="sm" variant="ghost" iconOnly icon={<Pencil />} tip="Edit" onClick={() => setEdit(true)} />}
      <Button size="sm" variant="ghost" iconOnly icon={<X />} tip="Reject" onClick={() => post('/pipeline/reject-plot-point', { id: pp.id }).then(refresh)} />
    </div>
  );
}

// ------------------------------------------------------------------ 3. structure

function StructureStep({ state, reload, job: _job }: { state: PipelineState | null; reload: () => void; job: any }) {
  const { project: p, job: run, refresh, go, toast } = useApp();
  const [busy, setBusy] = useState(false);
  const alts = state?.structures?.alternatives ?? [];
  const critiques = state?.structureCritiques ?? null;
  const [judging, setJudging] = useState(false);
  const running = useResumable('/pipeline/propose-structures', undefined, reload);
  const runningCritique = useResumable('/pipeline/critique-structures', undefined, reload);
  const working = busy || !!running;
  const judgingNow = judging || !!runningCritique;
  const critique = async () => {
    setJudging(true);
    try {
      await run('/pipeline/critique-structures', {}, 'Plan check');
      reload();
    } finally {
      setJudging(false);
    }
  };
  const propose = async (more = false) => {
    setBusy(true);
    try {
      await run('/pipeline/propose-structures', { more }, 'Structures');
      reload();
    } finally {
      setBusy(false);
    }
  };
  // Choosing one takes about a minute (the cast's voices are worked out for it), so it shows
  // as work in progress and nothing else can be picked meanwhile.
  const [picking, setPicking] = useState<number | null>(null);
  const afterPick = async () => {
    await refresh();
    reload();
    go('build', 'cards');
  };
  const runningPick = useResumable('/pipeline/pick-structure', undefined, (j) => j.state === 'done' && picking === null && void afterPick());
  const pickingNow = picking !== null || !!runningPick;
  const pick = async (i: number) => {
    setPicking(i);
    try {
      await run('/pipeline/pick-structure', { index: i }, 'Choosing the structure');
      toast({ kind: 'success', message: `Structure chosen: ${alts[i].label}`, detail: 'Next: plan the scenes, chapter by chapter.' });
      await afterPick();
    } finally {
      setPicking(null);
    }
  };
  if (p!.structure.acts.length && !alts.length)
    return (
      <div className="card">
        <div className="card-head">
          <h3>Structure chosen</h3>
        </div>
        <p className="muted" style={{ marginBottom: 12 }}>
          {plural(p!.structure.acts.length, 'act')}, {plural(p!.structure.acts.flatMap((a) => a.chapters).length, 'chapter')}. You can change the order of scenes in the manuscript at any time.
        </p>
        <Button icon={<Layers />} onClick={() => go('outline')}>
          Open the manuscript
        </Button>
      </div>
    );
  return (
    <div className="stack lg">
      {!alts.length && !working && (
        <Empty icon={<Shuffle />} title="Three different books" actions={<Button variant="primary" icon={<Sparkles />} onClick={() => propose()}>Propose three structures</Button>}>
          One shaped the way most readers would expect, one that breaks an expectation, and one surprising take. You’re choosing between genuinely different books, not three versions of the same one.
        </Empty>
      )}
      {working && <Working job={running} fallback="Planning three ways to tell the story" />}
      <StepError path="/pipeline/propose-structures" hidden={working} retry={() => propose(alts.length > 0)} />
      <StepError path="/pipeline/pick-structure" hidden={pickingNow} />
      <StepError path="/pipeline/critique-structures" hidden={judgingNow} retry={critique} />
      {pickingNow && <Working job={runningPick} fallback="Setting up the structure you chose" />}
      {judgingNow && <Working job={runningCritique} fallback="Checking each structure for weak spots" />}
      {alts.length > 0 && (
        <>
          <div className="alts">
            {alts.map((a, i) => (
              <article className="alt" key={i}>
                <div className="row">
                  <Badge kind={a.kind === 'obvious' ? 'outline' : a.kind === 'unexpected' ? 'accent' : 'info'}>{a.kind === 'obvious' ? 'The expected way' : a.kind === 'unexpected' ? 'Breaks an expectation' : 'A surprising take'}</Badge>
                </div>
                <h3>{a.label}</h3>
                <p className="rationale">{a.rationale}</p>
                <div className="acts">
                  {a.acts.map((act) => (
                    <div key={act.id}>
                      <div className="act-name">{act.title}</div>
                      <div className="chapters">{act.chapters.map((c) => c.title).join(' · ')}</div>
                    </div>
                  ))}
                </div>
                <div className="row wrap">
                  {a.characters.slice(0, 6).map((c) => (
                    <span key={c.bio.id} className="row" style={{ gap: 6, marginRight: 8 }}>
                      <Avatar id={c.bio.id} name={c.bio.name} />
                      <span className="faint" style={{ fontSize: 'var(--fs-label)' }}>{c.bio.name.split(' ')[0]}</span>
                    </span>
                  ))}
                </div>
                {critiques?.[i] && (
                  <div className="alt-critique">
                    <FindingList findings={critiques[i].findings} empty="No weak spots found." />
                  </div>
                )}
                <Button className="pick" variant="primary" icon={<Check />} onClick={() => pick(i)} disabled={working || judgingNow || pickingNow}>
                  {picking === i ? 'Setting it up…' : 'Pick this one'}
                </Button>
              </article>
            ))}
          </div>
          <div className="btn-row">
            <Button icon={<ScanSearch />} onClick={critique} disabled={working || judgingNow || pickingNow}>
              {critiques ? 'Check them again' : 'Check them for weak spots first'}
            </Button>
            <Button variant="ghost" icon={<RefreshCw />} onClick={() => propose(true)} disabled={working || judgingNow || pickingNow}>
              Show me more alternatives
            </Button>
          </div>
        </>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ 4. cards

function CardsStep({ state, reload, job: _job }: { state: PipelineState | null; reload: () => void; job: any }) {
  const { project: p, job: run, refresh, go, toast, fail } = useApp();
  const chapters = p!.structure.acts.flatMap((a) => a.chapters.map((c) => ({ ...c, act: a.title })));
  const first = chapters.find((c) => !c.scenes.length)?.id ?? chapters[0]?.id;
  const [sel, setSel] = useState(first);
  // Which chapter this page is planning ('*' = every remaining one), so another chapter's page stays quiet.
  const [busy, setBusy] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  // Cards for this chapter, or defaults for the rest, may still be running from before you left.
  const running = useResumable('/pipeline/propose-cards', { chapter: sel }, reload);
  const runningDefaults = useResumable('/pipeline/default-cards', undefined, () => (refresh(), reload()));
  const cardJobs = useApp().jobs.filter((j) => j.path === '/pipeline/propose-cards');
  const working = busy === sel || busy === '*' || !!running || !!runningDefaults;
  const ch = chapters.find((c) => c.id === sel);
  const alts = sel ? state?.cards[sel]?.alternatives : undefined;
  const propose = async () => {
    setBusy(sel ?? null);
    try {
      await run('/pipeline/propose-cards', { chapter: sel }, 'Planning the scenes');
      reload();
    } finally {
      setBusy(null);
    }
  };
  const pick = async (i: number) => {
    setPicking(true);
    try {
      await post('/pipeline/pick-cards', { chapter: sel, index: i });
      await refresh();
      reload();
      const next = chapters.find((c) => c.id !== sel && !c.scenes.length);
      if (next) setSel(next.id);
      else (toast({ kind: 'success', message: 'Every chapter is planned', detail: 'Next: write the scenes.' }), go('build', 'prose'));
    } catch (e) {
      fail('Could not save that choice')(e);
    } finally {
      setPicking(false);
    }
  };
  const defaults = async () => {
    setBusy('*');
    try {
      await run('/pipeline/default-cards', {}, 'Planning the scenes');
      await refresh();
      go('build', 'prose');
    } finally {
      setBusy(null);
    }
  };
  return (
    <div className="cards-step">
      <div className="card tight" style={{ position: 'sticky', top: 0 }}>
        <div className="list">
          {chapters.map((c) => (
            <button key={c.id} className="list-item" onClick={() => setSel(c.id)} style={sel === c.id ? { background: 'var(--accent-subtle)' } : undefined}>
              {c.scenes.length ? <Check size={14} style={{ color: 'var(--success)' }} /> : <BookText size={14} className="faint" />}
              <span className="grow">
                <div className="primary-text">{c.title || c.id}</div>
                <div className="secondary-text">{cardJobs.some((j) => j.about?.chapter === c.id) ? 'Planning…' : c.scenes.length ? plural(c.scenes.length, 'scene') : c.act}</div>
              </span>
            </button>
          ))}
        </div>
        {chapters.some((c) => !c.scenes.length) && (
          <Button variant="ghost" size="sm" style={{ width: '100%', marginTop: 8 }} onClick={defaults} disabled={working} title="Quillgon picks the first option for every chapter that has no scene plans yet">
            Choose for me for the rest
          </Button>
        )}
      </div>
      <div className="stack lg" style={{ minWidth: 0 }}>
        {ch && (
          <div>
            <h2 className="serif" style={{ fontSize: 'var(--fs-title-m)', marginBottom: 6 }}>{ch.title}</h2>
            <p className="muted" style={{ lineHeight: 1.55, maxWidth: '70ch' }}>{ch.summary}</p>
          </div>
        )}
        {ch && ch.scenes.length > 0 && !alts && (
          <div className="card">
            <div className="list">
              {ch.scenes.map((id) => {
                const s = p!.scenes.find((x) => x.id === id);
                return s ? (
                  <button key={id} className="list-item" onClick={() => go('scene', id)}>
                    <span className="faint">Scene {s.index + 1}</span>
                    <span className="grow" style={{ minWidth: 0 }}>
                      <div className="primary-text">{s.card.title}</div>
                      <div className="secondary-text wrap">{s.card.beats.join(' → ')}</div>
                    </span>
                  </button>
                ) : null;
              })}
            </div>
            <Button variant="ghost" size="sm" icon={<RefreshCw />} onClick={propose} disabled={working} style={{ marginTop: 8 }}>
              Propose new alternatives
            </Button>
          </div>
        )}
        {working && <Working job={running ?? runningDefaults} fallback="Planning the scenes" />}
        <StepError path="/pipeline/propose-cards" about={{ chapter: sel }} hidden={working} retry={propose} />
        <StepError path="/pipeline/default-cards" hidden={working} retry={defaults} />
        {ch && !ch.scenes.length && !alts && !working && (
          <Empty icon={<BookText />} title="Two ways to tell this chapter" actions={<Button variant="primary" icon={<Sparkles />} onClick={propose}>Plan it two ways</Button>}>
            One expected, one that does something different with the same material.
          </Empty>
        )}
        {alts && (
          <div className="alts">
            {alts.map((a, i) => (
              <article className="alt" key={i}>
                <Badge kind={a.kind === 'obvious' ? 'outline' : 'accent'}>{a.kind === 'obvious' ? 'The expected way' : 'Breaks an expectation'}</Badge>
                <h3>{a.label}</h3>
                <p className="rationale">{a.rationale}</p>
                {a.cards.map((c) => (
                  <div key={c.id} style={{ borderTop: '1px solid var(--border)', paddingTop: 10 }}>
                    <div className="row" style={{ marginBottom: 6 }}>
                      <Avatar id={c.pov} name={p!.characters.find((x) => x.id === c.pov)?.bio.name ?? c.pov} />
                      <strong>{c.title}</strong>
                    </div>
                    <ol className="beat-list">
                      {c.beats.map((b, j) => (
                        <li key={j}>{b}</li>
                      ))}
                    </ol>
                  </div>
                ))}
                {a.new_obligations.length > 0 && (
                  <div className="alt-critique">
                    <div className="faint" style={{ fontSize: 'var(--fs-label)', marginBottom: 4 }}>Setups for later</div>
                    {a.new_obligations.map((o) => (
                      <div key={o.id} className="row" style={{ gap: 6, fontSize: 'var(--fs-label)' }}>
                        <Link2 size={12} className="faint" /> {o.description}
                      </div>
                    ))}
                  </div>
                )}
                <Button className="pick" variant="primary" icon={<Check />} onClick={() => pick(i)} disabled={picking || working}>
                  {picking ? 'Saving…' : 'Pick this one'}
                </Button>
              </article>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ 5. prose

function ProseStep({ job: _job }: { job: any }) {
  const { project: p, job: run, go, toast, refresh } = useApp();
  const confirm = useConfirm();
  const [busy, setBusy] = useState<string | null>(null);
  // Writing carries on if you leave this page; coming back shows which chapter is being written.
  const runningAll = useResumable('/pipeline/write-all', undefined, () => refresh());
  const runningChapter = useResumable('/pipeline/write-chapter', undefined, () => refresh());
  const working = busy ?? (runningAll ? 'all' : runningChapter ? String(runningChapter.about?.chapter ?? 'all') : null);
  const chapters = p!.structure.acts.flatMap((a) => a.chapters);
  const sceneById = new Map(p!.scenes.map((s) => [s.id, s]));
  const unwritten = p!.scenes.filter((s) => s.sync === 'unwritten');
  // Before any prose, the first reader reads the scene cards: a slump or a guessable twist
  // found here costs cents to fix, not a rewrite.
  const nothingWritten = unwritten.length === p!.scenes.length && p!.scenes.length > 0;
  const outlineRead = p!.reader?.mode === 'outline' ? p!.reader : null;
  const readingOutline = useResumable('/quality/reader', undefined, () => refresh());
  const readOutline = async () => {
    setBusy('outline');
    try {
      const r = await run<{ mean_engagement: number }>('/quality/reader', { mode: 'outline' }, 'The test read of the plan');
      toast({ kind: 'success', message: 'The test reader has read the plan', detail: `Average interest ${r.mean_engagement} out of 5. The reader report shows where it dragged.`, action: { label: 'Open the report', run: () => go('reader') } });
    } finally {
      setBusy(null);
    }
  };
  // A few minutes a scene: the draft, then tidying its wording and noting what happened in it.
  const minutes = (n: number) => {
    const m = Math.max(1, Math.round(n * 2.5));
    return m < 60 ? `about ${m} minutes` : `about ${Math.round(m / 6) / 10} hours`;
  };
  const additional = p!.estimate.adaptive_remaining_usd;
  const cost = p!.estimate.total_usd ? `about $${p!.estimate.total_usd.toFixed(2)}` +
    (additional === undefined ? '' : ` plus up to $${additional.toFixed(2)} for adaptive writing`) : '';
  const write = async (chapter?: string) => {
    // The whole book is a long, paid job: say what it will take before it starts.
    if (!chapter && unwritten.length > 1) {
      const ok = await confirm({
        title: `Write all ${plural(unwritten.length, 'remaining scene')}?`,
        message: `This takes ${minutes(unwritten.length)}${cost ? ` and costs ${cost}` : ''}. You can keep using the app or leave it running, and you can stop it between scenes: everything already written is kept.`,
        confirmLabel: 'Start writing',
        cancelLabel: 'Not yet',
      });
      if (!ok) return;
    }
    setBusy(chapter ?? 'all');
    try {
      const r = await run<{ scene: string; words: number }[]>(chapter ? '/pipeline/write-chapter' : '/pipeline/write-all', chapter ? { chapter } : {}, 'Writing');
      toast({ kind: 'success', message: `Wrote ${plural(r.length, 'scene')}`, detail: `${r.reduce((n, x) => n + x.words, 0).toLocaleString('en')} words, each one tidied and checked against its plan.`, action: { label: 'Open the manuscript', run: () => go('outline') } });
    } finally {
      setBusy(null);
    }
  };
  return (
    <div className="stack lg">
      {nothingWritten && (
        <div className="card stack">
          <div className="card-head">
            <h3>{outlineRead ? 'The test reader has read your plan' : 'Before you write: a quick test read of the plan'}</h3>
            <span className="muted">
              {outlineRead
                ? `Average interest ${outlineRead.mean} out of 5${outlineRead.boredom.length ? `, with ${plural(outlineRead.boredom.length, 'slow stretch', 'slow stretches')}` : ', no slow stretches'}, and ${plural(outlineRead.predictions, 'twist')} guessed early. If it dragged, change the scene plans now: that is far cheaper than rewriting finished scenes.`
                : 'Optional, and it costs a few cents. A test reader goes through the scene plans. A slow middle or a twist that is easy to guess in the plan will be just as slow or easy to guess in the finished book.'}
            </span>
          </div>
          <div className="btn-row">
            <Button icon={<Telescope />} onClick={readOutline} disabled={!!working || !!readingOutline}>
              {readingOutline || busy === 'outline' ? 'Reading the plan…' : outlineRead ? 'Read it again' : 'Test-read the plan'}
            </Button>
            {outlineRead && (
              <Button variant="ghost" onClick={() => go('reader')}>
                Open the reader report
              </Button>
            )}
          </div>
        </div>
      )}
      <div className="card">
        <div className="card-head">
          <h3>Write the scenes</h3>
          <span className="muted">
            {unwritten.length
              ? `Quillgon drafts each scene from its plan, tidies the wording, and notes what happened in it. ${plural(unwritten.length, 'scene')} left: ${minutes(unwritten.length)}${cost ? `, ${cost}` : ''}.`
              : 'Every scene has been written.'}
          </span>
        </div>
        <div className="btn-row">
          <Button variant="primary" icon={<Wand2 />} onClick={() => write()} disabled={!!working || !unwritten.length}>
            {unwritten.length ? `Write all ${plural(unwritten.length, 'remaining scene')}` : 'Everything is written'}
          </Button>
          {!!unwritten.length && !p!.life && <Button variant="ghost" onClick={() => go('settings', 'writing')}>Choose voice, memory and pacing</Button>}
          {!unwritten.length && (
            <Button icon={<Telescope />} onClick={() => go('build', 'complete')}>
              Continue to review
            </Button>
          )}
        </div>
      </div>
      {(readingOutline || busy === 'outline') && <Working job={readingOutline} fallback="Reading the plan" />}
      {working && busy !== 'outline' && <Working job={runningAll ?? runningChapter} fallback="Writing" />}
      <StepError path="/pipeline/write-all" hidden={!!working} retry={() => write()} />
      <StepError path="/pipeline/write-chapter" hidden={!!working} />
      <StepError path="/quality/reader" hidden={!!working || !!readingOutline} retry={readOutline} />
      {chapters.map((c) => {
        const done = c.scenes.filter((s) => sceneById.get(s)?.sync !== 'unwritten').length;
        return (
          <div className="card tight" key={c.id}>
            <div className="row">
              <strong>{c.title || c.id}</strong>
              <span className="faint">
                {done}/{c.scenes.length} written
              </span>
              <span className="grow" />
              <div className="bar" style={{ width: 120 }}>
                <span style={{ width: `${(done / Math.max(1, c.scenes.length)) * 100}%`, background: 'var(--success)' }} />
              </div>
              <Button size="sm" icon={<PenLine />} onClick={() => write(c.id)} disabled={!!working || done === c.scenes.length}>
                {working === c.id ? 'Writing…' : 'Write chapter'}
              </Button>
            </div>
          </div>
        );
      })}
    </div>
  );
}

function ReviewStep() {
  const { project: p, go, job: run, jobs, toast } = useApp();
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState(false);
  const running = useResumable('/quality/reader', undefined, () => undefined);
  const runningCheck = useResumable('/quality/continuity', undefined, () => undefined);
  // The reader's own job: it says which scene it is on and for how long it has run.
  const readerJob = running ?? [...jobs].reverse().find((j) => j.name === 'reader' && j.state === 'running') ?? null;
  const working = busy || !!running;
  const checkingNow = checking || !!runningCheck;
  const read = async () => {
    setBusy(true);
    try {
      await run('/quality/reader', {}, 'The test read');
      toast({ kind: 'success', message: 'The test reader has finished' });
      go('reader');
    } finally {
      setBusy(false);
    }
  };
  const check = async () => {
    setChecking(true);
    try {
      await run('/quality/continuity', {}, 'The continuity check');
      toast({ kind: 'success', message: 'Continuity checked', detail: 'Anything it found is under “issues” at the bottom of the window.' });
    } finally {
      setChecking(false);
    }
  };
  return (
    <>
    {working && (
      <div style={{ marginBottom: 20 }}>
        <Working job={readerJob} fallback="Starting the test reader" />
      </div>
    )}
    {checkingNow && (
      <div style={{ marginBottom: 20 }}>
        <Working job={runningCheck} fallback="Checking continuity" />
      </div>
    )}
    <StepError path="/quality/reader" hidden={working} retry={read} />
    <StepError path="/quality/continuity" hidden={checkingNow} retry={check} />
    <Empty
      icon={<Telescope />}
      title={p!.reader ? 'Read it again' : 'Read it like a stranger would'}
      actions={
        <>
          <Button variant="primary" icon={<Telescope />} onClick={read} disabled={working || checkingNow}>
            {working ? 'Reading…' : 'Run the test reader'}
          </Button>
          {!p!.life && <Button onClick={() => go('reader')} disabled={working || checkingNow}>Review second draft options</Button>}
          <Button icon={<ScanSearch />} onClick={check} disabled={working || checkingNow}>
            {checkingNow ? 'Checking…' : 'Check continuity'}
          </Button>
        </>
      }
    >
      A test reader goes through the book one scene at a time, knowing only what it has read so far. It notes what it believes, what confuses it, how interested it is, and what it expects to happen. A twist it guesses early is the most useful thing it can tell you. Takes a few minutes and costs well under a dollar for most books.
    </Empty>
    </>
  );
}
