import { useState } from 'react';
import type { compareDrafts, previewReading, readBoth } from '@quillgon/core';
import { useConfirm } from '../components/confirm';
import { Button, Field, Working } from '../components/ui';
import { post } from '../lib/api';
import { useApp } from '../lib/app';
import { useResumable } from '../lib/jobs';
import { money } from '../lib/util';

type Report = Awaited<ReturnType<typeof compareDrafts>>;
type Details = Awaited<ReturnType<typeof previewReading>>;
type Reading = Awaited<ReturnType<typeof readBoth>>;

const verdict = (r: Pick<Reading, 'winner'> & { agreement: string }, a: string, b: string) => {
  if (r.agreement === 'unverified') return 'A quotation could not be verified';
  if (r.agreement === 'split') return 'The choice changed with reading order';
  if (r.agreement === 'different preferences') return 'The two questions gave different answers';
  if (r.winner === 'neither') return 'Both versions fell short';
  if (r.winner === 'tie') return 'No clear preference';
  return 'The reader preferred “' + (r.winner === 'a' ? a : b) + '”';
};

export function ReadingResult({ report }: { report: Report }) {
  const { current, branch, result, model } = report;
  if (!result.open || !result.craft) return null;
  const reading = (title: string, data: Reading) => <details className="more">
    <summary>{title} · {verdict(data, current, branch)}</summary>
    {data.votes.map((v, i) => <article className="stack" key={i}>
      <strong>Reading {i + 1} · A = {i ? branch : current} · B = {i ? current : branch}</strong>
      <p>{v.reason}</p>
      <blockquote>A · {v.a}</blockquote>
      <blockquote>B · {v.b}</blockquote>
      {v.risk && <p className="muted">{v.risk}</p>}
    </article>)}
    {data.agreement === 'unverified' && data.unmatched?.map((item, i) => <p key={i}>Reading {item.order} · Missing from “{item.project === 'first' ? current : branch}” · {item.claimed}</p>)}
  </details>;
  return <section className="stack" aria-live="polite">
    <h3>{verdict(result, current, branch)}</h3>
    <p className="muted">One model ({model}) read both versions in both orders. A preference requires agreement on all four readings. Your pages are unchanged.</p>
    {reading('Recommendation', result.open)}
    {reading('How the writing works', result.craft)}
    {report.estimatedUSD != null && <p className="muted">Estimated comparison cost · {money(report.estimatedUSD)}</p>}
    {report.file ? <p className="muted" style={{ overflowWrap: 'anywhere' }}>
      Saved report · {report.file} {window.quillgon?.reveal && <Button size="sm" onClick={() => window.quillgon?.reveal?.(report.file!)}>Show file</Button>}
    </p> : <p role="alert">Could not save the report. Copy the results before leaving this page.</p>}
  </section>;
}

export function DraftReading() {
  const { project, job, jobs, fail, toast } = useApp();
  const p = project!;
  const confirm = useConfirm();
  const [choice, setChoice] = useState('');
  const [preparing, setPreparing] = useState(false);
  const [budget, setBudget] = useState('1');
  const [report, setReport] = useState<Report>();
  const [folder, setFolder] = useState('');
  const running = useResumable('/adaptive/compare', { current: p.branches.current }, (j) => {
    if (j.state === 'done') setReport(j.result as Report);
  });
  const branches = p.branches.all.filter((n) => n !== p.branches.current && !/^before-adaptive-[0-9a-f]{10}$/.test(n));
  if (!branches.length) return null;
  const branch = branches.includes(choice) ? choice : branches[0];
  const valid = Number.isFinite(+budget) && +budget >= .01 && +budget <= 100 && /^\d*(?:\.\d{1,2})?$/.test(budget);
  const panel = async () => {
    setPreparing(true);
    try {
      const { dir } = await post<{ dir: string }>('/adaptive/panel', { branch });
      setFolder(dir);
      toast({ kind: 'success', message: 'Five private reading copies saved',
        action: window.quillgon?.reveal ? { label: 'Show folder', run: () => window.quillgon?.reveal?.(dir) } : undefined });
    } catch (e) { fail('Could not export the reader copies')(e); }
    finally { setPreparing(false); }
  };
  const compare = async () => {
    setPreparing(true);
    try {
      const info = await post<Details>('/adaptive/reading', { branch });
      const limit = +budget;
      const approved = await confirm({ title: 'Send both drafts to the AI reader?',
        message: 'Send all the pages of “' + info.current + '” and “' + info.branch + '” to ' + info.model + ' (' + info.provider +
          ') for four readings. The report will be saved in the export folder. ' + (info.provider === 'codex' ? 'This uses your Codex subscription quota. The dollar limit only covers metered calls.'
          : 'The comparison has a separate ' + money(limit) + ' limit at your model prices. An incomplete comparison may still cost money.'),
        confirmLabel: 'Compare both drafts' });
      if (!approved) return;
      setReport(undefined);
      setReport(await job<Report>('/adaptive/compare', { ...info, budget: limit, confirm: true }, 'Compare drafts'));
    } catch (e) { fail('Could not compare drafts')(e); }
    finally { setPreparing(false); }
  };
  return <section className="card stack">
    <h3>Compare drafts</h3>
    <p className="muted">Compare “{p.branches.current}” with another finished version. The reader sees the complete text without your notes or version names.</p>
    <fieldset disabled={preparing || jobs.length > 0} className="stack">
      <Field label="Other version">
        <select className="input" value={branch} onChange={(e) => { setChoice(e.target.value); setFolder(''); }}>
          {branches.map((name) => <option key={name}>{name}</option>)}
        </select>
      </Field>
      <div className="row wrap"><Button onClick={panel}>Export blind reader copies</Button><span className="muted">Works offline. Nothing is sent.</span></div>
      {folder && <p className="muted" style={{ overflowWrap: 'anywhere' }}>Share only individual files in “readers”. Keep “private” to yourself. Saved in {folder}</p>}
      {p.mode === 'live' && <>
        <Field label="Comparison budget (USD)" hint="Separate from your writing allowance. One judge answers two questions in both orders.">
          <input type="number" className="input" style={{ maxWidth: 140 }} min="0.01" max="100" step="0.01"
            aria-invalid={!valid} value={budget} onChange={(e) => setBudget(e.target.value)} />
        </Field>
        {!valid && <p role="alert">Enter $0.01 to $100 with up to two decimal places.</p>}
        <div className="row wrap"><Button onClick={compare} disabled={!valid}>Ask the AI reader</Button></div>
      </>}
    </fieldset>
    {running && <Working job={running} />}
    {report && report.current === p.branches.current && report.branch === branch && <ReadingResult report={report} />}
  </section>;
}
