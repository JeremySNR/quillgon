import { useEffect, useState } from 'react';
import { SpellCheck } from 'lucide-react';
import { get } from '../lib/api';
import { useApp } from '../lib/app';
import { StepError } from '../components/step-error';
import { useResumable } from '../lib/jobs';
import type { ProofReport } from '../lib/types';
import { ago, plural } from '../lib/util';
import { Badge, Button, Working } from '../components/ui';

/**
 * The whole-book proofread: one read for what slips between scenes (a deadline that moves,
 * a "he" who was "she", the same opening again and again), then a fix of each scene named.
 */
export function Proofread() {
  const { project: p, job: run, toast, refresh } = useApp();
  const [report, setReport] = useState<ProofReport | null>(null);
  const [busy, setBusy] = useState(false);
  const load = async () => setReport(await get<ProofReport | null>('/reports/proof'));
  useEffect(() => {
    void load();
  }, []);
  const running = useResumable('/quality/proof', undefined, () => void load());
  const working = busy || !!running;
  if (!p) return null;
  const title = (id: string) => {
    const i = p.scenes.findIndex((s) => s.id === id);
    const s = p.scenes[i];
    return s?.card.title || (i >= 0 ? `Scene ${i + 1}` : 'A scene');
  };
  const start = async () => {
    setBusy(true);
    try {
      const r = await run<ProofReport>('/quality/proof', {}, 'The proofread');
      toast({
        kind: 'success',
        message: r.slips.length ? `The proofread fixed ${plural(r.fixed.length, 'scene')}` : 'The proofread found nothing to fix',
        detail: r.slips.length ? `${plural(r.slips.length, 'slip')} found` : undefined,
      });
      await load();
      await refresh?.();
    } finally {
      setBusy(false);
    }
  };
  const groups: { label: string; kind: ProofReport['slips'][number]['kind'] }[] = [
    { label: 'One scene against another', kind: 'inconsistency' },
    { label: 'Done too often', kind: 'repeat' },
  ];
  return (
    <div className="card">
      <div className="card-head">
        <h3>Proofread the whole book</h3>
        {report && <Badge kind={report.slips.length ? 'accent' : 'success'}>{report.slips.length ? `${plural(report.slips.length, 'slip')} fixed in ${plural(report.fixed.length, 'scene')}` : 'Nothing found'}</Badge>}
        {report && (
          <span className="faint" style={{ fontSize: 'var(--fs-label)' }}>
            Last run {ago(report.ran_at)}
          </span>
        )}
        <span style={{ flex: 1 }} />
        <Button icon={<SpellCheck />} onClick={start} disabled={working}>
          {report ? 'Proofread again' : 'Proofread and fix'}
        </Button>
      </div>
      <div className="stack">
        <p className="faint" style={{ lineHeight: 1.55 }}>
          Reads every scene in one go for what slips between them: a date or a number that changes, someone who is “he” in one scene and “she” in another, the same opening used again and again. Each scene it names is then corrected, changing only those words.
          Scenes you have locked are left alone. Every change is in the book’s history and can be undone.
        </p>
        {working && <Working job={running} fallback="Proofreading" />}
        <StepError path="/quality/proof" hidden={working} retry={start} />
        {report &&
          !working &&
          groups.map((g) => {
            const slips = report.slips.filter((s) => s.kind === g.kind);
            if (!slips.length) return null;
            return (
              <div key={g.kind}>
                <span className="faint">{g.label}:</span>
                <ul style={{ margin: '6px 0 0', paddingLeft: 20, lineHeight: 1.55 }}>
                  {slips.map((s, i) => (
                    <li key={i}>
                      <strong>{title(s.scene)}:</strong> {s.problem}
                      {report.failed.some((f) => f.scene === s.scene) && <span className="faint"> (could not be fixed)</span>}
                    </li>
                  ))}
                </ul>
              </div>
            );
          })}
      </div>
    </div>
  );
}
