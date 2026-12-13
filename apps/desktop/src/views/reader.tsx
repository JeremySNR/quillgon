import { useEffect, useState } from 'react';
import { Activity, AlertTriangle, CheckCircle2, CircleHelp, Eye, Moon, Telescope, Target, Scale, ScrollText } from 'lucide-react';
import { get } from '../lib/api';
import { useApp } from '../lib/app';
import { StepError } from '../components/step-error';
import { useResumable } from '../lib/jobs';
import type { ReaderReport as Report } from '../lib/types';
import { ago, plural } from '../lib/util';
import { Badge, Button, Empty, Segmented, Working } from '../components/ui';
import { PlanCritique } from './critique';
import { SecondDraft } from './second-draft';
import { StructuralDraft } from './reshape';
import { Proofread } from './proofread';
import type { TwistCheck } from '../lib/types';
import { EngagementChart } from '../components/chart';

export function ReaderReport() {
  const { project: p, job: run, go, toast } = useApp();
  const [list, setList] = useState<{ id: string; ran_at: string; scope: string; mean: number }[]>([]);
  const [report, setReport] = useState<Report | null>(null);
  const [busy, setBusy] = useState(false);
  const [act, setAct] = useState('');
  const [mode, setMode] = useState<'prose' | 'outline'>('prose');
  const [sel, setSel] = useState<string | null>(null);
  const load = async (id?: string) => {
    const l = await get('/reports/reader');
    setList(l);
    const pick = id ?? l[0]?.id;
    setReport(pick ? await get<Report>(`/reports/reader/${pick}`) : null);
  };
  useEffect(() => {
    load();
  }, []);
  // A reader run carries on if you leave; coming back shows it running and opens its report when it ends.
  const running = useResumable('/quality/reader', undefined, (j) => void load(j.state === 'done' ? (j.result as Report).id : undefined));
  const working = busy || !!running;
  if (!p) return null;
  // "scene 12" for a scene id: its place in the book, never the raw id.
  const sceneName = (id: string | null | undefined, cap = false) => {
    const i = p ? p.scenes.findIndex((s) => s.id === id) : -1;
    return i < 0 ? (cap ? 'A scene' : 'a scene') : `${cap ? 'Scene' : 'scene'} ${i + 1}`;
  };
  const runReader = async () => {
    setBusy(true);
    try {
      const r = await run<Report>('/quality/reader', { ...(act ? { act } : {}), mode }, mode === 'outline' ? 'The test read of the plan' : 'The test read');
      toast({ kind: 'success', message: 'The test reader has finished', detail: `Average interest ${r.mean_engagement} out of 5` });
      await load(r.id);
    } finally {
      setBusy(false);
    }
  };
  const written = p.scenes.filter((s) => s.sync !== 'unwritten').length;
  const canRead = mode === 'outline' ? p.scenes.length > 0 : written > 0;
  const pageStatus = report && report.id === p.reader?.id ? p.reader.pageStatus : report?.pageStatus;
  const selEntry = report?.log.find((e) => e.scene === sel);

  return (
    <div className="page">
      <div className="page-inner wide">
        <div className="page-head">
          <div>
            <h1>Reader report</h1>
            <p className="sub">A test reader goes through the book one scene at a time, with no notes and no idea what comes next. It shows where interest dips, what is confusing, and which twists are guessed early.</p>
          </div>
          <div className="actions">
            {list.length > 1 && (
              <select className="select" style={{ width: 200 }} value={report?.id ?? ''} onChange={(e) => load(e.target.value)} aria-label="Which test read to show">
                {list.map((r) => (
                  <option key={r.id} value={r.id}>
                    {new Date(r.ran_at).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })} · {r.scope}
                  </option>
                ))}
              </select>
            )}
            <select className="select" style={{ width: 140 }} value={act} onChange={(e) => setAct(e.target.value)} aria-label="How much to read">
              <option value="">Whole book</option>
              {p.structure.acts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.title || a.id}
                </option>
              ))}
            </select>
            <Segmented
              value={mode}
              onChange={setMode}
              options={[
                { value: 'prose', label: 'The text' },
                { value: 'outline', label: 'The plan' },
              ]}
            />
            <Button variant="primary" icon={mode === 'outline' ? <ScrollText /> : <Telescope />} onClick={runReader} disabled={working || !canRead}>
              {mode === 'outline' ? 'Test-read the plan' : 'Run the test reader'}
            </Button>
          </div>
        </div>
        {working && <div style={{ marginBottom: 20 }}><Working job={running} fallback="Reading" /></div>}
        <StepError path="/quality/reader" hidden={working} retry={runReader} />
        {!p.life && written > 0 && written === p.scenes.length && <SecondDraft key={p.dir} onSaved={() => void load(report?.id)} />}
        {!p.life && written > 0 && written === p.scenes.length && <StructuralDraft key={p.dir + '-reshape'} onSaved={() => void load(report?.id)} />}
        {!report ? (
          <div className="stack lg">
            <Empty icon={<Activity />} title={written ? 'No test reads yet' : 'Test-read the plan first'}>
              {written
                ? 'Run the test reader to see how interest rises and falls, where it got confused, and which twists it saw coming.'
                : 'Nothing is written yet, but the test reader can read the scene plans. A twist that can be guessed from the plan will be guessed from the book, and it is far cheaper to fix now.'}
            </Empty>
            {written >= 2 && <Proofread />}
            {p.scenes.length > 0 && <PlanCritique />}
          </div>
        ) : (
          <div className="stack lg">
            {pageStatus === 'changed' && <p className="card" role="status">These results describe an earlier draft. Run the test reader again to assess the current pages.</p>}
            {pageStatus === 'unverified' && <p className="muted">This older report may describe different pages. Check its date before comparing scores.</p>}
            <div className="tiles">
              <div className="tile">
                <span className="tile-label">
                  <Activity /> Average interest
                </span>
                <span className="tile-value">
                  {report.mean_engagement.toFixed(1)}
                  <small>out of 5</small>
                </span>
                <span className="tile-foot">
                  {plural(report.scenes.length, 'scene')} · {report.mode === 'outline' ? 'from the plan · ' : ''}
                  {ago(report.ran_at)}
                </span>
              </div>
              {!p.life && <div className="tile">
                <span className="tile-label">
                  <Target /> Twists guessed early
                </span>
                <span className="tile-value" style={{ color: report.predictions.length ? 'var(--warning)' : 'var(--success)' }}>
                  {report.predictions.length}
                </span>
                <span className="tile-foot">{report.predictions.length ? 'The most useful thing this report tells you' : 'Nothing was guessed before its reveal'}</span>
              </div>}
              <div className="tile">
                <span className="tile-label">
                  <CircleHelp /> Confusion never cleared up
                </span>
                <span className="tile-value">{report.confusions.filter((c) => !c.resolved_in).length}</span>
                <span className="tile-foot">{plural(report.confusions.length, 'confusing moment')} in total</span>
              </div>
              <div className="tile">
                <span className="tile-label">
                  <Moon /> Slow stretches
                </span>
                <span className="tile-value" style={{ color: report.boredom.length ? 'var(--danger)' : undefined }}>
                  {report.boredom.length}
                </span>
                <span className="tile-foot">3 or more scenes in a row rated 2 or below</span>
              </div>
            </div>

            {report.verdict && (
              <div className="card">
                <div className="card-head">
                  <h3>The book as a whole</h3>
                  <Badge kind={report.verdict.grade >= 7 ? 'success' : report.verdict.grade >= 5 ? 'accent' : 'warning'}>{report.verdict.grade} out of 10</Badge>
                  <span className="faint" style={{ fontSize: 'var(--fs-label)' }}>A strict grade: 5 is a competent manuscript, 7 is good enough to publish, 9 is a book people press on their friends.</span>
                </div>
                <div className="stack">
                  <p style={{ lineHeight: 1.55 }}>
                    <span className="faint">Strongest: </span>
                    {report.verdict.strongest}
                  </p>
                  <p style={{ lineHeight: 1.55 }}>
                    <span className="faint">Weakest: </span>
                    {report.verdict.weakest}
                  </p>
                  {report.verdict.sag && report.verdict.sag.toLowerCase() !== 'none' && (
                    <p style={{ lineHeight: 1.55 }}>
                      <span className="faint">Where it sags: </span>
                      {report.verdict.sag}
                    </p>
                  )}
                  <p style={{ lineHeight: 1.55 }}>
                    <span className="faint">The ending: </span>
                    {report.verdict.ending}
                  </p>
                  {report.verdict.repetition.length > 0 && (
                    <div>
                      <span className="faint">Repeats itself:</span>
                      <ul style={{ margin: '6px 0 0', paddingLeft: 20, lineHeight: 1.55 }}>
                        {report.verdict.repetition.map((x, i) => (
                          <li key={i}>{x}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              </div>
            )}

            {written >= 2 && report.mode !== 'outline' && <Proofread />}

            <div className="card">
              <div className="card-head">
                <h3>Interest by scene</h3>
                <span className="faint" style={{ fontSize: 'var(--fs-label)' }}>Click a point to see what the test reader thought. Shaded areas are slow stretches. Arcs show a twist guessed early.</span>
              </div>
              <EngagementChart
                points={report.engagement.map((e) => ({ id: e.scene, label: e.title, value: e.engagement, act: p.scenes.find((s) => s.id === e.scene)?.act }))}
                acts={p.structure.acts.map((a) => ({ id: a.id, title: a.title || a.id }))}
                boredom={report.boredom}
                predictions={report.predictions.map((x) => ({ from: x.guessed_in, to: x.revealed_in, label: x.prediction }))}
                onSelect={setSel}
                selected={sel}
              />
              {selEntry && (
                <div className="card flat tight" style={{ marginTop: 12 }}>
                  <div className="row" style={{ marginBottom: 8 }}>
                    <span className="faint">{sceneName(selEntry.scene, true)}</span>
                    <strong>{p.scenes.find((s) => s.id === selEntry.scene)?.card.title}</strong>
                    <Badge kind="accent">{selEntry.engagement} out of 5</Badge>
                    <span className="grow" />
                    <Button size="sm" variant="ghost" icon={<Eye />} onClick={() => go('scene', selEntry.scene)}>
                      Open scene
                    </Button>
                  </div>
                  <p style={{ lineHeight: 1.55 }}>
                    <span className="faint">Believes: </span>
                    {selEntry.believes}
                  </p>
                  <p style={{ lineHeight: 1.55, marginTop: 6 }}>
                    <span className="faint">Expects: </span>
                    {selEntry.expects}
                  </p>
                  {selEntry.dipped && (
                    <p style={{ lineHeight: 1.55, marginTop: 6 }}>
                      <span className="faint">Attention drifted: </span>
                      {selEntry.dipped}
                    </p>
                  )}
                  {selEntry.would_cut && (
                    <p style={{ lineHeight: 1.55, marginTop: 6 }}>
                      <span className="faint">Would have skipped: </span>
                      {selEntry.would_cut}
                    </p>
                  )}
                  {selEntry.predictions.length > 0 && (
                    <p style={{ lineHeight: 1.55, marginTop: 6 }}>
                      <span className="faint">Predicts: </span>
                      {selEntry.predictions.join(' · ')}
                    </p>
                  )}
                </div>
              )}
            </div>

            {!p.life && report.twists?.length > 0 && <TwistTable twists={report.twists} />}

            <div className="two-col">
              <div className="card">
                <div className="card-head">
                  <h3>{p.life ? 'What the test reader saw coming' : 'Twists the test reader saw coming'}</h3>
                </div>
                {report.predictions.length ? (
                  <div className="stack">
                    {report.predictions.map((x, i) => (
                      <div key={i} className="banner warning" style={{ marginBottom: 0 }}>
                        <AlertTriangle />
                        <div className="banner-body">
                          <span className="banner-title">
                            Guessed in {sceneName(x.guessed_in)}, revealed in {sceneName(x.revealed_in)} ({plural(x.early_by, 'scene')} early)
                          </span>
                          <span className="serif" style={{ fontStyle: 'italic' }}>“{x.prediction}”</span>
                          <span className="faint">The truth: {x.statement}</span>
                          <div className="btn-row">
                            <Button size="sm" onClick={() => go('scene', x.guessed_in)}>
                              What gave it away?
                            </Button>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="row" style={{ color: 'var(--success)' }}>
                    <CheckCircle2 size={16} /> No twist was guessed before it happened.
                  </p>
                )}
              </div>
              <div className="card">
                <div className="card-head">
                  <h3>Where the test reader got confused</h3>
                </div>
                {report.confusions.length ? (
                  <div className="list">
                    {report.confusions.map((c) => (
                      <button key={c.id} className="list-item" onClick={() => go('scene', c.scene)}>
                        {c.resolved_in ? <CheckCircle2 size={15} style={{ color: 'var(--success)' }} /> : <CircleHelp size={15} style={{ color: 'var(--warning)' }} />}
                        <span className="grow">
                          <div className="primary-text" style={{ fontWeight: 400, whiteSpace: 'normal' }}>{c.text}</div>
                          <div className="secondary-text">
                            {sceneName(c.scene, true)} · {c.resolved_in ? `cleared up in ${sceneName(c.resolved_in)}` : 'never cleared up'}
                          </div>
                        </span>
                      </button>
                    ))}
                  </div>
                ) : (
                  <p className="muted">The test reader followed everything.</p>
                )}
              </div>
            </div>

            <PlanCritique />

            <div className="card">
              <div className="card-head">
                <h3>Reading log</h3>
              </div>
              <div className="list">
                {report.log.map((e, i) => (
                  <details key={e.scene} style={{ borderBottom: '1px solid var(--border)', padding: '8px 4px' }}>
                    <summary style={{ cursor: 'pointer', display: 'flex', gap: 12, alignItems: 'center' }}>
                      <span className="mono faint" style={{ width: 28 }}>{i + 1}</span>
                      <span style={{ fontWeight: 500 }}>{p.scenes.find((s) => s.id === e.scene)?.card.title ?? sceneName(e.scene, true)}</span>
                      <span className="grow" />
                      <span className="faint">{'●'.repeat(e.engagement)}{'○'.repeat(5 - e.engagement)}</span>
                    </summary>
                    <div className="stack" style={{ padding: '10px 0 6px 40px', gap: 6 }}>
                      <p><span className="faint">Believes: </span>{e.believes}</p>
                      <p><span className="faint">Expects: </span>{e.expects}</p>
                      {e.predictions.length > 0 && <p><span className="faint">Predicts: </span>{e.predictions.join(' · ')}</p>}
                    </div>
                  </details>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

const VERDICT: Record<TwistCheck['verdict'], { label: string; kind: 'success' | 'warning' | 'danger' | 'outline'; help: string }> = {
  good: { label: 'Earned', kind: 'success', help: 'Not guessed early, and fair in hindsight' },
  guessable: { label: 'Guessed early', kind: 'warning', help: 'Fair, but the test reader saw it coming: hide a clue better or add a red herring' },
  unearned: { label: 'Out of nowhere', kind: 'warning', help: 'Not guessed, but not earned either: set up a clue earlier' },
  'guessable-and-unearned': { label: 'Both', kind: 'danger', help: 'Guessed early and still felt unfair' },
  unknown: { label: 'Not rated', kind: 'outline', help: 'The test reader did not say whether it felt fair' },
};

/** A good twist passes two tests at once: nobody saw it coming, and it was fair. */
function TwistTable({ twists }: { twists: TwistCheck[] }) {
  const { go, project: p } = useApp();
  const sceneName = (id: string, cap = false) => {
    const i = p ? p.scenes.findIndex((s) => s.id === id) : -1;
    return i < 0 ? (cap ? 'A scene' : 'a scene') : `${cap ? 'Scene' : 'scene'} ${i + 1}`;
  };
  return (
    <div className="card">
      <div className="card-head">
        <h3>
          <Scale size={16} style={{ verticalAlign: -2, marginRight: 6 }} />
          Twists, judged from both sides
        </h3>
        <span className="muted">Surprising going in, inevitable looking back.</span>
      </div>
      <table className="table">
        <thead>
          <tr>
            <th>Scene</th>
            <th>What is revealed</th>
            <th>Guessed early?</th>
            <th>Fair in hindsight</th>
            <th>Verdict</th>
          </tr>
        </thead>
        <tbody>
          {twists.map((t) => (
            <tr key={t.scene} onClick={() => go('scene', t.scene)} title={VERDICT[t.verdict].help}>
              <td>{sceneName(t.scene, true)}</td>
              <td style={{ maxWidth: 420 }}>{t.what}</td>
              <td>{t.guessed ? <span style={{ color: 'var(--warning)' }}>in {sceneName(t.guessed.guessed_in)}, {plural(t.guessed.early_by, 'scene')} early</span> : <span className="faint">no</span>}</td>
              <td>
                {t.fairness === null ? (
                  <span className="faint">—</span>
                ) : (
                  <span className="fair" aria-label={`${t.fairness} of 5`}>
                    {[1, 2, 3, 4, 5].map((n) => (
                      <i key={n} className={n <= t.fairness! ? 'on' : ''} />
                    ))}
                  </span>
                )}
              </td>
              <td>
                <Badge kind={VERDICT[t.verdict].kind}>{VERDICT[t.verdict].label}</Badge>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
