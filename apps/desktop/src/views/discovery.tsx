import { useCallback, useEffect, useState } from 'react';
import { BookOpen, ChevronDown, ChevronRight, Link2 } from 'lucide-react';
import type { Discovery, DiscoveryStep, DiscoverySuggestion, TurningLink } from '@quillgon/core';
import { Badge, Button, Field, Working } from '../components/ui';
import { get, post } from '../lib/api';
import { useApp } from '../lib/app';
import { useResumable } from '../lib/jobs';
import { StepError } from '../components/step-error';

/** A suggestion stays in the book's private working area until the author
 * chooses what should actually travel with the project. */
export function DiscoveryPanel({ step, canSuggest = true }: { step: DiscoveryStep; canSuggest?: boolean }) {
  const { project, job, refresh, toast } = useApp();
  const [proposal, setProposal] = useState<DiscoverySuggestion | null>();
  const [open, setOpen] = useState(false);
  const [focus, setFocus] = useState('');
  const [budget, setBudget] = useState('1');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const trials = step === 'discovery';
  const url = '/novel/' + step;
  const title = trials ? 'Explore before outlining' : 'Prepare the turning points';
  const saved = project?.book.writing[step];
  const active = trials ? project?.hasDiscovery : project?.hasPreparation;
  const show = useCallback((d: DiscoverySuggestion | null) => {
    setProposal(d);
    if (d) setOpen(true);
  }, []);
  const load = useCallback(() => get<DiscoverySuggestion | null>(url).then(show, (e) => setError(e.message)), [url, show]);
  useEffect(() => { void load(); }, [load]);
  const running = useResumable(url + '/suggest', undefined, () => void load());
  const working = busy || !!running;
  const act = async (action: string, edits?: Discovery | TurningLink[]) => {
    setBusy(true);
    setError('');
    try {
      if (action === 'suggest') {
        show(await job<DiscoverySuggestion>(url + '/suggest', { budgetUSD: Number(budget), focus }, title));
      } else {
        await post(url + '/' + action, { id: proposal?.id, edits });
        if (action !== 'off') show(null);
        await refresh();
        if (action === 'apply') {
          setOpen(false);
          toast({ kind: 'success', message: trials ? 'Direction saved for planning and writing' : 'Links saved for future scenes' });
        }
      }
    } catch (e) {
      if (action !== 'suggest') setError((e as Error).message);
    } finally { setBusy(false); }
  };
  if (!project || (!canSuggest && !saved && !proposal)) return null;
  const toggle = open || !!running;
  const name = (id: string) => project.scenes.find((s) => s.id === id)?.card.title || id;
  return (
    <section className="card stack novel-work" aria-label={title}>
      <div className="row wrap">
        {trials ? <BookOpen size={18} /> : <Link2 size={18} />}
        <h3 className="grow">{title}</h3>
        {saved && <Badge kind={active ? 'success' : 'warning'}>{active ? 'In use' : 'Plan changed · paused'}</Badge>}
        {proposal && <span className="muted num">${proposal.spent.toFixed(3)}</span>}
        <Button variant="ghost" icon={toggle ? <ChevronDown /> : <ChevronRight />} aria-expanded={toggle}
          disabled={!!running} onClick={() => setOpen(!open)}>{toggle ? 'Close' : proposal || saved ? 'Review' : 'Explore'}</Button>
      </div>
      <p className="muted">{trials
        ? 'Try pivotal scenes before committing to a plot. Choose what the planner takes from them. The trial pages stay out of your manuscript.'
        : 'Find an earlier moment that could make a later decision feel earned. The later writer can check the actual earlier pages.'}</p>
      {toggle && <>
        {saved && !proposal && <div className="editor-strength stack">
          {'vision' in saved ? <><p>{saved.vision}</p><p>{saved.shape}</p><p>{saved.voice}</p></>
            : saved.links.map((l) => <div key={l.earlier + '/' + l.later}><strong>{name(l.earlier)} → {name(l.later)}</strong><p>{l.prepare}</p><p>{l.choice}</p></div>)}
          {!active && <p className="muted">These notes no longer match the book. They will stay out of the next request.</p>}
          <div><Button disabled={working} onClick={() => act('off')}>Remove from future work</Button></div>
        </div>}
        {proposal === null && canSuggest && <>
          <Field label={trials ? 'What would you like to explore?' : 'Which choice concerns you?'} hint="Optional">
            <textarea className="textarea" value={focus} rows={2} maxLength={2000} onChange={(e) => setFocus(e.target.value)} disabled={working} />
          </Field>
          <div className="row wrap">
            <Field label="Spending limit (USD)"><input type="number" className="input num" min={.01} max={100} step={.01}
              value={budget} onChange={(e) => setBudget(e.target.value)} style={{ width: 125 }} disabled={working} /></Field>
            <span className="muted grow">{project.mode === 'offline' ? 'Practice mode uses example text.' :
              trials ? 'Two requests to your editor using the premise, cast and settled events.' : 'One request to your editor using the outline and planned facts.'}</span>
          </div>
          <div><Button onClick={() => act('suggest')} disabled={working || !(+budget >= .01 && +budget <= 100)}>
            {trials ? 'Write trial pages' : 'Suggest earlier moments'}
          </Button></div>
        </>}
        {proposal?.step === 'discovery' && <div className="stack">
          {proposal.pages.map((page, i) => <details key={i} className="advanced">
            <summary>{i + 1} · {page.title}</summary>
            <div className="novel-pages">{page.prose}</div>
          </details>)}
          {proposal.reading.evidence.map((item, i) => <div className="editor-strength" key={i}>
            <p className="serif">“{item.quote}”</p><p>{item.discovery}</p>
          </div>)}
          <p className="muted">What to leave out · {proposal.reading.let_go}</p>
          {(['vision', 'shape', 'voice'] as const).map((key, i) => <Field key={key}
            label={['What the reader should experience', 'How this could change the plot', 'What the scene writer hears'][i]}>
            <textarea className="textarea" value={proposal.reading.direction[key]} maxLength={[800, 1600, 600][i]} rows={i === 1 ? 6 : 3}
              onChange={(e) => setProposal({ ...proposal, reading: { ...proposal.reading, direction: { ...proposal.reading.direction, [key]: e.target.value } } })} />
          </Field>)}
        </div>}
        {proposal?.step === 'preparation' && <>
          <p>{proposal.reading.reading}</p>
          {proposal.reading.links.map((l, i) => {
            const update = (link?: TurningLink) => setProposal({ ...proposal, reading: { ...proposal.reading,
              links: proposal.reading.links.flatMap((old, n) => n !== i ? [old] : link ? [link] : []) } });
            return <div className="stack editor-proposal" key={l.earlier + '/' + l.later}>
              <div className="row wrap"><strong className="grow">{name(l.earlier)} → {name(l.later)}</strong><Button variant="ghost" onClick={() => update()}>Omit link</Button></div>
              <Field label="Earlier scene" hint="Check for spoilers. This is the only part sent to the earlier writer.">
                <textarea className="textarea" value={l.prepare} maxLength={500} rows={3} onChange={(e) => update({ ...l, prepare: e.target.value })} />
              </Field>
              <Field label="Later choice"><textarea className="textarea" value={l.choice} maxLength={600} rows={3} onChange={(e) => update({ ...l, choice: e.target.value })} /></Field>
              <Field label="Find earlier passages using these words" hint="One word or phrase per line, up to six">
                <textarea className="textarea" rows={Math.max(2, l.trace.length)} value={l.trace.join('\n')} disabled={working}
                  onChange={(e) => update({ ...l, trace: e.target.value.split('\n') })} />
              </Field>
            </div>;
          })}
          {!proposal.reading.links.length && <p className="muted">No links to apply. The manuscript is unchanged.</p>}
        </>}
        {proposal && <div className="btn-row">
          <Button variant="primary" disabled={working || !canSuggest || (proposal.step === 'preparation' && !proposal.reading.links.length)}
            onClick={() => act('apply', proposal.step === 'discovery' ? proposal.reading.direction : proposal.reading.links)}>
            {trials ? 'Use this direction' : 'Use these links'}
          </Button>
          <Button variant="ghost" disabled={working} onClick={() => act('discard')}>Discard suggestion</Button>
        </div>}
        {working && <Working job={running} fallback={title} />}
        <StepError path={url + '/suggest'} hidden={working || !!proposal} />
      </>}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
