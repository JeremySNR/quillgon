import { useEffect, useState } from 'react';
import { Gauge, ScanSearch, ShieldCheck, ThumbsUp } from 'lucide-react';
import { get } from '../lib/api';
import { useApp } from '../lib/app';
import { StepError } from '../components/step-error';
import { useResumable } from '../lib/jobs';
import type { Critique, Predictability, ShapeFinding } from '../lib/types';
import { ago, cx } from '../lib/util';
import { Badge, Button, Working } from '../components/ui';

export const FINDING: Record<ShapeFinding['kind'], string> = {
  'theme-stated': 'Theme stated, not shown',
  'single-track': 'Only one storyline',
  'flat-escalation': 'Stakes don’t rise',
  'tidy-resolution': 'Everything resolves at once',
  'no-moral-ambiguity': 'No one is in the wrong for a good reason',
  archetype: 'A stock character',
  rushed: 'Rushed',
  'sagging-middle': 'Sagging middle',
  'passive-protagonist': 'Things just happen to the main character',
  coincidence: 'Solved by coincidence',
  'unpaid-setup': 'Setup never paid off',
  'acceptance-ending': 'Ends on a quiet realisation',
  'protagonist-solves-all': 'The main character resolves everything',
  'ideas-debated': 'People debate instead of wanting',
  'rumour-device': 'News arrives as hearsay',
  'same-shape-scenes': 'Scenes all built the same way',
  'no-subtext': 'Nothing left unsaid',
  'generic-beat': 'Could be any book',
  overplanned: 'Planned in too much detail',
  other: 'Note',
};

export function FindingList({ findings, empty }: { findings: ShapeFinding[]; empty?: string }) {
  if (!findings.length)
    return (
      <div className="row muted" style={{ padding: '6px 2px' }}>
        <ShieldCheck size={15} style={{ color: 'var(--success)' }} /> {empty ?? 'No weak spots found.'}
      </div>
    );
  const order = { high: 0, medium: 1, low: 2 };
  return (
    <ul className="findings">
      {[...findings]
        .sort((a, b) => order[a.severity] - order[b.severity])
        .map((f, i) => (
          <li key={i} className={cx('finding', f.severity)}>
            <div className="row" style={{ gap: 8 }}>
              <span className={cx('sev', f.severity)} aria-label={`${f.severity} importance`} />
              <strong>{FINDING[f.kind]}</strong>
              {f.where && <span className="faint mono">{f.where}</span>}
            </div>
            <p className="finding-evidence">{f.evidence}</p>
            {f.suggestion && <p className="finding-fix">{f.suggestion}</p>}
          </li>
        ))}
    </ul>
  );
}

/** The whole-plan critic: run it before writing, when changing the plan is cheap. */
export function PlanCritique() {
  const { project: p, job: run, jobs } = useApp();
  const [c, setC] = useState<Critique | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    get<Critique | null>('/reports/critique').then(setC).catch(() => undefined);
  }, [p?.critique?.ran_at]);
  // The check carries on if you leave; coming back shows it running and picks up its result.
  const running = useResumable('/critique', undefined, (j) => j.state === 'done' && setC(j.result as Critique));
  const working = busy || !!running;
  const go = async () => {
    setBusy(true);
    try {
      setC(await run<Critique>('/critique', {}, 'Plan check'));
    } finally {
      setBusy(false);
    }
  };
  const findings = c ? [...c.mechanical, ...c.findings] : [];
  return (
    <div className="card">
      <div className="card-head">
        <h3>Plan check</h3>
        <span className="muted grow">Finds the weak spots in your plan before a word is written.</span>
        <Button size="sm" icon={<ScanSearch />} onClick={go} disabled={working || !p?.scenes.length}>
          {c ? 'Check again' : 'Check the plan'}
        </Button>
      </div>
      {working && <Working job={running} fallback="Reading the plan" />}
      <StepError path="/critique" hidden={working} retry={go} />
      {c && !working && (
        <>
          <FindingList findings={findings} />
          {c.strengths.length > 0 && (
            <div className="strengths">
              {c.strengths.map((s, i) => (
                <div key={i} className="row muted" style={{ gap: 8 }}>
                  <ThumbsUp size={13} style={{ color: 'var(--success)' }} /> {s}
                </div>
              ))}
            </div>
          )}
          <p className="faint" style={{ fontSize: 'var(--fs-label)', marginTop: 8 }}>Checked {ago(c.ran_at)}</p>
        </>
      )}
      {!c && !working && <p className="muted">Looks for a story with only one storyline, a sagging middle, an ending that is too tidy, themes stated outright, rushed relationships, setups that are never paid off, and scenes that all end on a quiet realisation.</p>}
    </div>
  );
}

/** “Would a model have picked this turn anyway?” for one scene. */
export function PredictabilityCheck({ scene }: { scene: string }) {
  const { job: run } = useApp();
  const [r, setR] = useState<Predictability | null>(null);
  const [localBusy, setBusy] = useState(false);
  // Sampling carries on if you leave the scene; coming back shows it and picks up its result.
  const busy = !!useResumable(`/scenes/${scene}/predictability`, undefined, (j) => j.state === 'done' && setR(j.result as Predictability)) || localBusy;
  const go = async () => {
    setBusy(true);
    try {
      setR(await run<Predictability>(`/scenes/${scene}/predictability`, {}, 'How easy is this to guess?'));
    } finally {
      setBusy(false);
    }
  };
  const tone = r?.verdict === 'predictable' ? 'danger' : r?.verdict === 'expected' ? 'warning' : 'success';
  return (
    <div className="predict">
      <div className="row">
        <Gauge size={15} className="faint" />
        <span className="grow" style={{ fontWeight: 600 }}>
          How easy is this to guess?
        </span>
        <Button size="sm" variant="ghost" onClick={go} disabled={busy}>
          {busy ? 'Checking…' : r ? 'Check again' : 'Check it'}
        </Button>
      </div>
      {r && (
        <div className="stack" style={{ marginTop: 8 }}>
          <div className="row">
            <Badge kind={tone}>{r.verdict === 'predictable' ? 'Easy to guess' : r.verdict === 'expected' ? 'Fairly easy to guess' : 'Hard to guess'}</Badge>
            <span className="faint" style={{ fontSize: 'var(--fs-label)' }}>
              The AI guessed what happens here {Math.round(r.score * 100)}% of the time
            </span>
          </div>
          <ul className="samples">
            {r.samples.map((s, i) => (
              <li key={i} className={cx(s.similarity >= 0.3 && 'match')}>
                {s.text}
              </li>
            ))}
          </ul>
        </div>
      )}
      {!r && <p className="faint" style={{ fontSize: 'var(--fs-label)', margin: '4px 0 0' }}>Asks the AI what it would have made happen here. If it guesses what you planned, readers will too.</p>}
    </div>
  );
}
