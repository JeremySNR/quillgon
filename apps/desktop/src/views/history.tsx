import { useEffect, useState } from 'react';
import { GitBranch, GitCommitHorizontal, RotateCcw, Spline } from 'lucide-react';
import { get, post } from '../lib/api';
import { useApp } from '../lib/app';
import { useResumable } from '../lib/jobs';
import type { Commit } from '../lib/types';
import { ago, cx, plural } from '../lib/util';
import { Button, Empty } from '../components/ui';
import { ProseDiff } from '../components/diff';
import { useConfirm } from '../components/confirm';

interface Compare {
  a: string;
  b: string;
  files: string[];
  scenes: { id: string; card: { a: string | null; b: string | null }; prose: { a: string | null; b: string | null } }[];
}

const body = (md: string | null) => (md ?? '').replace(/^---[\s\S]*?---\s*/, '');

export function HistoryView({ id }: { id?: string }) {
  const { project: p, job, jobs, toast, go, fail, refresh } = useApp();
  const confirm = useConfirm();
  const branch = p?.branches.current;
  const [opening, setOpening] = useState(false);
  const [log, setLog] = useState<Commit[]>([]);
  const [sel, setSel] = useState<string | null>(null);
  const [patch, setPatch] = useState<{ files: string[]; patch: string } | null>(null);
  const [cmp, setCmp] = useState<Compare | null>(null);
  const compareBranch = id?.startsWith('compare:') ? id.slice(8) : null;
  // A revert carries on if you leave; coming back shows it running and reloads the log when it ends.
  const [reverted, setReverted] = useState(0);
  const reverting = useResumable('/history/revert', undefined, () => setReverted((n) => n + 1));

  useEffect(() => {
    let current = true;
    get<Commit[]>('/history?limit=200').then((l) => {
      if (!current) return;
      setLog(l);
      if (!compareBranch) setSel(id && l.some((c) => c.hash === id) ? id : (l[0]?.hash ?? null));
    }, fail('Could not load the history'));
    return () => { current = false; };
  }, [p?.totals.words, branch, p?.ripple?.round, id, reverted, fail, compareBranch]);
  useEffect(() => {
    let current = true;
    setPatch(null);
    if (sel) get(`/history/${sel}`).then((data) => { if (current) setPatch(data); }, fail('Could not load that change'));
    return () => { current = false; };
  }, [sel, fail]);
  useEffect(() => {
    if (compareBranch) get<Compare>(`/branches/compare?a=main&b=${encodeURIComponent(compareBranch)}`).then(setCmp, fail('Could not compare the what-if'));
    else setCmp(null);
  }, [compareBranch, fail]);

  if (!p) return null;
  const openVersion = async (hash: string) => {
    const ok = await confirm({ title: 'Continue from this version?', message: 'Quillgon will open a new what-if at this point. You can return to “' + p.branches.current + '” with all its later changes.', confirmLabel: 'Open new what-if' });
    if (!ok) return;
    setOpening(true);
    try {
      const opened = await post<{ name: string; from: string }>('/history/continue', { hash });
      await refresh();
      toast({ kind: 'success', message: 'Opened “' + opened.name + '”', detail: 'The later version stays in “' + opened.from + '”.' });
      go('dashboard');
    } catch (e) { fail('Could not open this version')(e); }
    finally { setOpening(false); }
  };
  const revert = async (hash: string) => {
    const ok = await confirm({ title: 'Undo this change?', message: 'The undo is saved as a new change, so nothing is lost and you can undo it again.', confirmLabel: 'Undo this change', danger: true });
    if (!ok) return;
    try {
      await job('/history/revert', { hash }, 'Undoing the change');
      toast({ kind: 'success', message: 'Change undone' });
    } catch {
      // job() has already reported it
    }
  };

  return (
    <div className="page">
      <div className="page-inner wide">
        <div className="page-head">
          <div>
            <h1>{compareBranch ? `What-if: ${compareBranch}` : 'History'}</h1>
            <p className="sub">{compareBranch ? 'Scene by scene, how this what-if differs from the main version.' : 'Open a saved version as a new what-if or undo an individual change.'}</p>
          </div>
          <div className="actions">
            {p.branches.all
              .filter((b) => b !== 'main')
              .map((b) => (
                <Button key={b} size="sm" variant={compareBranch === b ? 'primary' : 'default'} icon={<Spline />} onClick={() => go('history', `compare:${b}`)}>
                  Compare {b}
                </Button>
              ))}
            {compareBranch && (
              <Button size="sm" variant="ghost" onClick={() => go('history')}>
                Back to history
              </Button>
            )}
          </div>
        </div>
        {cmp ? (
          cmp.scenes.length ? (
            <div className="stack lg">
              {cmp.scenes.map((s) => (
                <div className="card" key={s.id}>
                  <div className="card-head">
                    {p.scenes.some((x) => x.id === s.id) ? <span className="faint">Scene {p.scenes.findIndex((x) => x.id === s.id) + 1}</span> : <span className="faint">New scene</span>}
                    <h3>{p.scenes.find((x) => x.id === s.id)?.card.title}</h3>
                    <span className="faint">Main version → {cmp.b}</span>
                  </div>
                  {s.prose.a !== s.prose.b ? <ProseDiff before={body(s.prose.a)} after={body(s.prose.b)} /> : <pre className="patch">{s.card.b}</pre>}
                </div>
              ))}
            </div>
          ) : (
            <Empty icon={<GitBranch />} title="No scene is different yet">
              {cmp.files.length ? `So far this what-if has changed ${plural(cmp.files.length, 'other part')} of the book, but no scenes.` : 'This what-if has not changed anything yet.'}
            </Empty>
          )
        ) : (
          <div className="history-split">
            <div className="card tight" style={{ maxHeight: 'calc(100vh - 220px)', overflowY: 'auto' }}>
              {log.map((c) => (
                <div key={c.hash} className={cx('timeline-commit', c.message.startsWith('Ripple') && 'ripple')} style={sel === c.hash ? { background: 'var(--accent-subtle)' } : undefined} onClick={() => setSel(c.hash)} role="button" tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setSel(c.hash); } }}>
                  <span className="node" />
                  <span>
                    <div className="msg">{c.message}</div>
                  </span>
                  <span className="when">{ago(c.date)}</span>
                </div>
              ))}
            </div>
            <div className="card" style={{ minWidth: 0 }}>
              {patch && sel ? (
                <>
                  <div className="card-head">
                    <GitCommitHorizontal size={16} />
                    <h3>{log.find((c) => c.hash === sel)?.message}</h3>
                    <Button size="sm" variant="primary" className="more" icon={<GitBranch />} onClick={() => openVersion(sel)} disabled={opening || !!jobs.length}>
                      {opening ? 'Opening…' : 'Continue from here'}
                    </Button>
                    <Button size="sm" icon={<RotateCcw />} onClick={() => revert(sel)} disabled={opening || !!reverting}>
                      {reverting ? 'Undoing…' : 'Undo this change'}
                    </Button>
                  </div>
                  {log.find((c) => c.hash === sel)?.body && <pre className="patch" style={{ marginBottom: 12 }}>{log.find((c) => c.hash === sel)?.body}</pre>}
                  <div className="faint" style={{ marginBottom: 8 }} title={patch.files.join('\n')}>What changed · {plural(patch.files.length, 'file')}</div>
                  <pre className="patch">
                    {patch.patch.split('\n').slice(0, 800).map((l, i) => (
                      <div key={i} className={l.startsWith('+') && !l.startsWith('+++') ? 'a' : l.startsWith('-') && !l.startsWith('---') ? 'd' : l.startsWith('@@') ? 'h' : ''}>
                        {l || ' '}
                      </div>
                    ))}
                  </pre>
                </>
              ) : (
                <p className="muted">Choose a saved change to see it.</p>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
