import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Check, CircleSlash, Eye, Lock, LockOpen, PenLine, RotateCcw, Undo2, Waves, X, Wand2, Play, Plus, AlertTriangle, CheckCircle2, Hourglass } from 'lucide-react';
import { get, post, put } from '../lib/api';
import { useApp } from '../lib/app';
import { useResumable } from '../lib/jobs';
import type { RippleData, RippleItem, SceneCard } from '../lib/types';
import { ago, cx, factLabel, firstName, plural } from '../lib/util';
import { Badge, Button, Dialog, Empty, Field, Kbd, ListEditor, Working } from '../components/ui';
import { CardDiff, ProseDiff, ProseSideBySide } from '../components/diff';
import { BlastRadius } from '../components/blast-radius';
import { useConfirm } from '../components/confirm';
import { ignoreShortcut, openLayers } from '../lib/layers';

const STATUS: Record<string, { label: string; kind?: 'success' | 'warning' | 'danger' | 'info' | 'accent' | 'outline' }> = {
  pending: { label: 'To review', kind: 'outline' },
  proposed: { label: 'Proposed', kind: 'accent' },
  accepted: { label: 'Accepted', kind: 'success' },
  rejected: { label: 'Rejected' },
  no_change: { label: 'No change', kind: 'outline' },
  conflict: { label: 'Conflict', kind: 'danger' },
  resolved: { label: 'Kept locked', kind: 'info' },
  error: { label: 'Error', kind: 'danger' },
};

/** The state of a scene's text during a review, in plain words. */
const PROSE_STATUS: Record<string, string> = {
  pending: 'Text to revise',
  proposed: 'New text proposed',
  accepted: 'New text accepted',
  rejected: 'Text kept as it is',
  locked: 'Text locked',
};

function severity(it: RippleItem): string {
  if (it.status === 'conflict') return 'var(--danger)';
  if (it.status === 'accepted' || it.status === 'no_change' || it.status === 'resolved') return 'var(--success)';
  if (it.status === 'rejected') return 'var(--text-3)';
  return it.hop <= 1 ? 'var(--warning)' : 'var(--info)';
}

export function RippleReview() {
  const { project: p, go, toast, refresh, jobs, fail } = useApp();
  const confirm = useConfirm();
  const [data, setData] = useState<RippleData | null | undefined>(undefined);
  const [sel, setSel] = useState<string | null>(null);
  const [localBusy, setBusy] = useState<string | null>(null);
  const [past, setPast] = useState<{ id: string; created: string; description: string; state: string; rounds: number }[]>([]);
  const [proseMode, setProseMode] = useState<'inline' | 'side'>('inline');
  const [editing, setEditing] = useState<SceneCard | null>(null);

  const load = useCallback(async () => {
    const d = await get<RippleData | null>('/ripple');
    setData(d);
    if (!d) setPast(await get('/ripples'));
  }, []);
  useEffect(() => {
    load().catch(fail('Could not load the knock-on changes'));
  }, [load, fail, p?.ripple?.round]);

  const round = data?.rounds[data.rounds.length - 1];
  const items = round?.items ?? [];
  useEffect(() => {
    if (items.length && (!sel || !items.some((i) => i.scene === sel))) setSel(items[0].scene);
  }, [items, sel]);
  const item = items.find((i) => i.scene === sel) ?? null;

  const act = useCallback(
    async (label: string, fn: () => Promise<RippleData | void>) => {
      setBusy(label);
      try {
        const d = await fn();
        if (d) setData(d);
        else await load();
      } catch (e) {
        // Jobs have already reported their own failure; fail() skips those.
        fail(`${label} failed`)(e);
      } finally {
        setBusy(null);
        refresh();
      }
    },
    [load, refresh, fail],
  );
  const { job: runJob } = useApp();
  // Ripple work carries on if you leave this page; coming back shows it running and reloads when it ends.
  const reloadRipple = () => (void load().catch(() => undefined), refresh());
  const proposing = useResumable('/ripple/propose', undefined, reloadRipple);
  const proposingProse = useResumable('/ripple/propose-prose', undefined, reloadRipple);
  const applying = useResumable('/ripple/apply', undefined, reloadRipple);
  const reverting = useResumable('/ripple/revert', undefined, reloadRipple);
  const running = proposing ?? proposingProse ?? applying ?? reverting;
  const busy = localBusy ?? (proposing ? 'Review' : proposingProse ? 'Text revision' : applying ? 'Apply' : reverting ? 'Undo' : null);

  const accept = (scene: string, card?: SceneCard) => act('Accept', () => post('/ripple/accept', { scene, card }));
  const reject = (scene: string) => act('Reject', () => post('/ripple/reject', { scene }));
  const proposeOne = (scene?: string) => act('Review', () => runJob('/ripple/propose', { scene }, 'Review'));
  const proposeProse = (scene?: string) => act('Text revision', () => runJob('/ripple/propose-prose', { scene }, 'Text revision'));
  const acceptProse = (scene: string) => act('Accept text', () => post('/ripple/accept-prose', { scene }));
  const rejectProse = (scene: string) => act('Reject text', () => post('/ripple/reject-prose', { scene }));
  const resolve = (scene: string, resolution: string) =>
    act('Resolve', async () => {
      if (resolution === 'revert') {
        await runJob('/ripple/revert', {}, 'Undo');
        toast({ kind: 'success', message: 'The original change was undone' });
        return;
      }
      return post('/ripple/resolve', { scene, resolution });
    });
  const apply = () =>
    act('Apply', async () => {
      const d = await runJob<RippleData>('/ripple/apply', {}, 'Apply this step');
      toast({
        kind: d.state === 'capped' ? 'warning' : 'success',
        message: d.state === 'done' ? 'Knock-on changes complete' : d.state === 'capped' ? 'Stopped at the step limit' : `Step ${d.rounds.length - 1} saved`,
        detail: d.state === 'reviewing' ? `The accepted changes affect ${plural(d.rounds[d.rounds.length - 1].items.length, 'more scene')}. Step ${d.rounds.length} is ready.` : undefined,
      });
      return d.state === 'reviewing' ? d : undefined;
    });

  // "scene 12" for a scene id: its place in the book, never the raw id.
  const sceneName = (id: string | null | undefined, cap = false) => {
    const i = p ? p.scenes.findIndex((s) => s.id === id) : -1;
    return i < 0 ? (cap ? 'A scene' : 'a scene') : `${cap ? 'Scene' : 'scene'} ${i + 1}`;
  };

  const blockers = useMemo(() => {
    const out: string[] = [];
    for (const it of items) {
      if (['pending', 'proposed', 'error'].includes(it.status)) out.push(`${sceneName(it.scene, true)}: ${it.status === 'pending' ? 'plan not reviewed' : it.status === 'proposed' ? 'plan change awaiting your decision' : 'plan review failed'}`);
      if (it.status === 'conflict') out.push(`${sceneName(it.scene, true)}: locked, needs your decision`);
      if (it.prose.status === 'pending' || it.prose.status === 'proposed') out.push(`${sceneName(it.scene, true)}: ${it.prose.status === 'pending' ? 'text not revised' : 'new text awaiting your decision'}`);
    }
    return out;
  }, [items]);

  // keyboard review: j/k move, a/r decide, shift+enter applies. The listener is attached once
  // and reads the latest state through a ref.
  const keyState = { items, sel, item, busy, editing, blockers, accept, acceptProse, reject, rejectProse, apply };
  const latest = useRef(keyState);
  latest.current = keyState;
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      const { items, sel, item, busy, editing, blockers, accept, acceptProse, reject, rejectProse, apply } = latest.current;
      if (ignoreShortcut(e.target) || e.metaKey || e.ctrlKey || e.altKey || busy || editing || openLayers() > 0) return;
      const i = items.findIndex((x) => x.scene === sel);
      if (e.key === 'j' || e.key === 'ArrowDown') (e.preventDefault(), setSel(items[Math.min(items.length - 1, i + 1)]?.scene ?? sel));
      else if (e.key === 'k' || e.key === 'ArrowUp') (e.preventDefault(), setSel(items[Math.max(0, i - 1)]?.scene ?? sel));
      else if (item && e.key === 'a') {
        if (item.status === 'proposed') accept(item.scene);
        else if (item.prose.status === 'proposed') acceptProse(item.scene);
      } else if (item && e.key === 'r') {
        if (item.status === 'proposed') reject(item.scene);
        else if (item.prose.status === 'proposed') rejectProse(item.scene);
      } else if (e.key === 'Enter' && e.shiftKey && !blockers.length) apply();
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, []);

  // Roving focus: when the selection moves by keyboard inside the list, focus follows it.
  const list = useRef<HTMLElement>(null);
  useEffect(() => {
    const root = list.current;
    if (!sel || !root || !root.contains(document.activeElement)) return;
    root.querySelector<HTMLElement>(`[data-scene="${CSS.escape(sel)}"]`)?.focus();
  }, [sel]);

  const revertRipple = async (id?: string) => {
    const ok = await confirm({
      title: id ? 'Undo these knock-on changes?' : 'Undo everything?',
      message: id ? 'Every change made here is undone, including the original edit. The undo is kept in History as a saved change, so nothing is lost.' : 'The original change and everything applied since are undone. The undo is kept in History as a saved change, so nothing is lost.',
      confirmLabel: 'Undo',
      danger: true,
    });
    if (!ok) return;
    if (id) await runJob('/ripple/revert', { id }, 'Undo').then(load, () => undefined);
    else await act('Undo', () => runJob('/ripple/revert', {}, 'Undo'));
  };

  if (!p) return null;
  if (data === undefined) return <div className="page"><div className="page-inner"><div className="skeleton" style={{ height: 400 }} /></div></div>;

  if (!data)
    return (
      <div className="page">
        <div className="page-inner">
          <Empty icon={<Waves />} title="No knock-on changes to review" actions={<Button icon={<Eye />} onClick={() => go('outline')}>Open the manuscript</Button>}>
            Knock-on changes come up when you change something the rest of the book depends on: a scene plan, who knows what, a thread, a turning point, or the order of scenes. Or describe a change below. You’ll review every proposed change here before anything is rewritten.
          </Empty>
          <ChangeAcrossBook onStarted={(d) => setData(d)} />
          {past.length > 0 && (
            <div className="card" style={{ maxWidth: 720, margin: '0 auto' }}>
              <div className="card-head">
                <h3>Past knock-on changes</h3>
              </div>
              <div className="list">
                {past.slice(0, 12).map((r) => (
                  <div key={r.id} className="list-item" style={{ cursor: 'default' }}>
                    {r.state === 'done' ? <CheckCircle2 size={16} style={{ color: 'var(--success)' }} /> : r.state === 'reverted' ? <Undo2 size={16} className="faint" /> : <CircleSlash size={16} className="faint" />}
                    <span className="grow">
                      <div className="primary-text" style={{ fontWeight: 400 }}>{r.description}</div>
                      <div className="secondary-text">
                        {r.state === 'done' ? 'Finished' : r.state === 'reverted' ? 'Undone' : r.state === 'capped' ? 'Stopped at the step limit' : 'Stopped early'} · {plural(r.rounds, 'step')} · {ago(r.created)}
                      </div>
                    </span>
                    {r.state === 'done' && (
                      <Button size="sm" variant="ghost" icon={<RotateCcw />} onClick={() => void revertRipple(r.id)}>
                        Undo
                      </Button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    );

  const names = (id: string) => firstName(p.characters, id);
  const job = jobs[jobs.length - 1];
  const pendingCards = items.filter((i) => i.status === 'pending').length;
  const pendingProse = items.filter((i) => i.prose.status === 'pending').length;

  return (
    <div className="review" data-busy={busy ?? ""} data-sel={sel ?? ""} data-editing={editing ? "1" : ""} data-item={item?.status ?? ""}>
      {/* ------------------------------------------------ origin */}
      <section className="origin" aria-label="The change">
        <div>
          <div className="section-title">The change</div>
          <p style={{ fontSize: 15, lineHeight: 1.5 }} className="serif">{data.description}</p>
          <InstructionBox key={data.id} value={data.instruction ?? ''} reviewed={items.some((i) => i.status !== 'pending' && i.kind === 'card')} onSaved={setData} />
        </div>
        <div className="blast-wrap">
          <BlastRadius
            items={items}
            order={p.scenes.map((s) => s.id)}
            handled={data.handled}
            selected={sel}
            onSelect={setSel}
            colour={severity}
            titles={Object.fromEntries(p.scenes.map((s) => [s.id, s.card.title]))}
          />
          <div className="blast-legend faint">Inner ring: directly affected. The book runs clockwise from the top.</div>
        </div>
        <div className="stack" style={{ gap: 8 }}>
          <div className="row">
            <span className="label">Step {round!.n}</span>
            <span className="faint" style={{ fontSize: 'var(--fs-caption)' }}>of up to {data.roundCap}</span>
          </div>
          <div className="round-meter" aria-hidden>
            {Array.from({ length: data.roundCap }, (_, i) => (
              <span key={i} className={i < data.rounds.length ? 'on' : ''} />
            ))}
          </div>
          <span className="faint" style={{ fontSize: 'var(--fs-caption)' }}>
            {data.hopLimit > 1 ? 'Covers scenes directly and indirectly affected.' : 'Covers directly affected scenes only.'} Accepted plan changes can affect more scenes in the next step.
          </span>
        </div>
        <div className="stack" style={{ gap: 8 }}>
          {pendingCards > 0 && (
            <Button icon={<Wand2 />} onClick={() => proposeOne()} disabled={!!busy}>
              Review {plural(pendingCards, 'scene')}
            </Button>
          )}
          {pendingProse > 0 && (
            <Button icon={<PenLine />} onClick={() => proposeProse()} disabled={!!busy}>
              Revise the text for {plural(pendingProse, 'scene')}
            </Button>
          )}
          <Button variant="primary" icon={<Play />} onClick={apply} disabled={!!busy || blockers.length > 0} title={blockers.join('\n')}>
            Apply step {round!.n} <Kbd>⇧↵</Kbd>
          </Button>
          {blockers.length > 0 && <span className="faint" style={{ fontSize: 'var(--fs-caption)' }}>{plural(blockers.length, 'decision')} left before this step can be applied.</span>}
        </div>
        {busy && <Working job={running} fallback={busy} />}
        {data.state === 'capped' && (
          <div className="banner warning">
            <AlertTriangle />
            <div className="banner-body">
              <span className="banner-title">Stopped at the step limit</span>
              <span>Still inconsistent: {data.remaining.map((r) => sceneName(r.scene)).join(', ')}</span>
            </div>
          </div>
        )}
        {round!.listed.length > 0 && (
          <div className="stack" style={{ gap: 6 }}>
            <div className="section-title">Possibly related</div>
            <span className="faint" style={{ fontSize: 'var(--fs-caption)', marginTop: -6 }}>Similar scenes that are not clearly affected. They are left alone unless you include them.</span>
            {round!.listed.map((l) => (
              <div key={l.scene} className="row" style={{ justifyContent: 'space-between' }}>
                <span>
                  <span className="faint">{sceneName(l.scene, true)}</span> {p.scenes.find((s) => s.id === l.scene)?.card.title}
                </span>
                <Button size="sm" variant="ghost" icon={<Plus />} onClick={() => act('Include', () => post('/ripple/expand', { scene: l.scene }))}>
                  Include
                </Button>
              </div>
            ))}
          </div>
        )}
        <span className="grow" />
        <div className="stack" style={{ gap: 6 }}>
          <Button variant="ghost" size="sm" icon={<RotateCcw />} onClick={() => void revertRipple()}>
            Undo everything
          </Button>
          <Button variant="ghost" size="sm" icon={<X />} onClick={() => act('Stop', () => post('/ripple/abandon').then(() => undefined))}>
            Stop reviewing (keep what’s applied)
          </Button>
        </div>
      </section>

      {/* ------------------------------------------------ affected */}
      <section className="affected" aria-label="Affected scenes" role="listbox" ref={list}>
        <div className="row" style={{ padding: '6px 12px 10px', justifyContent: 'space-between' }}>
          <span className="label">{plural(items.length, 'affected scene')}</span>
          <span className="faint" style={{ fontSize: 'var(--fs-caption)' }}>
            <Kbd>j</Kbd> <Kbd>k</Kbd> move · <Kbd>a</Kbd> <Kbd>r</Kbd> decide
          </span>
        </div>
        {items.map((it) => (
          <button key={it.scene} className="affected-item" role="option" aria-selected={it.scene === sel} tabIndex={it.scene === sel ? 0 : -1} data-scene={it.scene} onClick={() => setSel(it.scene)}>
            <span className="sev" style={{ background: severity(it) }} />
            <span style={{ minWidth: 0 }}>
              <div className="t">
                <span className="faint">{sceneName(it.scene, true)}</span> {it.title}
              </div>
              <div className="r">{it.kind === 'origin' ? 'Your edit; the text needs to follow' : it.reasons[0]}</div>
            </span>
            <span className="stack" style={{ gap: 4, alignItems: 'flex-end' }}>
              <Badge kind={STATUS[it.status]?.kind}>{it.kind === 'origin' ? 'Your edit' : STATUS[it.status]?.label}</Badge>
              {it.prose.status !== 'none' && <span className="hop">{(PROSE_STATUS[it.prose.status] ?? it.prose.status).toUpperCase()}</span>}
              {it.prose.status === 'none' && <span className="hop">{it.hop <= 1 ? 'DIRECTLY AFFECTED' : 'INDIRECTLY AFFECTED'}</span>}
            </span>
          </button>
        ))}
      </section>

      {/* ------------------------------------------------ diff */}
      <section className="diffpane" aria-label="Proposed change">
        {item ? (
          <ItemDetail
            key={item.scene}
            item={item}
            names={names}
            facts={p.facts}
            busy={!!busy}
            proseMode={proseMode}
            setProseMode={setProseMode}
            onAccept={() => accept(item.scene)}
            onReject={() => reject(item.scene)}
            onEdit={() => setEditing(item.card?.after ?? null)}
            onPropose={() => proposeOne(item.scene)}
            onProposeProse={() => proposeProse(item.scene)}
            onAcceptProse={() => acceptProse(item.scene)}
            onRejectProse={() => rejectProse(item.scene)}
            onReopen={() => act('Undo', () => post('/ripple/reopen', { scene: item.scene }))}
            onResolve={(r) => resolve(item.scene, r)}
            onOpen={() => go('scene', item.scene)}
          />
        ) : (
          <Empty icon={<CheckCircle2 />} title="Nothing to review in this step">
            Apply the step to save it.
          </Empty>
        )}
      </section>

      {editing && (
        <EditCardDialog
          card={editing}
          onClose={() => setEditing(null)}
          onSave={(c) => {
            setEditing(null);
            accept(c.id, c);
          }}
        />
      )}
    </div>
  );
}

function ItemDetail(props: {
  item: RippleItem;
  names: (id: string) => string;
  facts: { id: string; statement: string }[];
  busy: boolean;
  proseMode: 'inline' | 'side';
  setProseMode: (m: 'inline' | 'side') => void;
  onAccept: () => void;
  onReject: () => void;
  onEdit: () => void;
  onPropose: () => void;
  onProposeProse: () => void;
  onAcceptProse: () => void;
  onRejectProse: () => void;
  onReopen: () => void;
  onResolve: (r: 'unlock' | 'keep' | 'revert') => void;
  onOpen: () => void;
}) {
  const { item: it, names, facts, busy } = props;
  return (
    <div style={{ maxWidth: 760 }}>
      <div className="row" style={{ marginBottom: 6 }}>
        <span className="hop">{it.hop <= 1 ? 'DIRECTLY AFFECTED' : 'INDIRECTLY AFFECTED'}</span>
        <span className="faint" style={{ fontSize: 'var(--fs-caption)' }}>{Math.round(it.confidence * 100)}% confidence</span>
        <span className="grow" />
        <Button size="sm" variant="ghost" icon={<Eye />} onClick={props.onOpen}>
          Open scene
        </Button>
      </div>
      <h2 className="serif" style={{ fontSize: 'var(--fs-title-m)' }}>{it.title}</h2>
      <div className="reasons">
        <ul>
          {it.reasons.map((r, i) => (
            <li key={i}>{r}</li>
          ))}
        </ul>
      </div>

      {it.status === 'conflict' && (
        <>
          <div className="banner danger">
            <Lock />
            <div className="banner-body">
              <span className="banner-title">This scene is locked ({it.conflict?.lock === 'card' ? 'its plan' : it.conflict?.lock === 'prose' ? 'its text' : 'its plan and its text'})</span>
              <span>The change contradicts it, but it won’t be touched without your permission.</span>
            </div>
          </div>
          <div className="conflict-options">
            <button className="option" onClick={() => props.onResolve('unlock')} disabled={busy}>
              <LockOpen />
              <span>
                <div className="ot">Unlock and include it</div>
                <div className="od">Quillgon proposes a change for this scene like any other.</div>
              </span>
            </button>
            <button className="option" onClick={() => props.onResolve('keep')} disabled={busy}>
              <Lock />
              <span>
                <div className="ot">Keep it as it is</div>
                <div className="od">Make a note of the inconsistency and move on.</div>
              </span>
            </button>
            <button className="option" onClick={() => props.onResolve('revert')} disabled={busy}>
              <Undo2 />
              <span>
                <div className="ot">Undo the original change</div>
                <div className="od">Undo the edit that started these knock-on changes. Nothing else changes.</div>
              </span>
            </button>
          </div>
        </>
      )}

      {it.status === 'pending' && (
        <div className="banner info">
          <Hourglass />
          <div className="banner-body">
            <span className="banner-title">Not reviewed yet</span>
            <span>Quillgon reads the change, why this scene is affected, and the plan for this scene, then proposes the smallest fix, or says nothing needs to change.</span>
            <div className="btn-row">
              <Button size="sm" variant="primary" icon={<Wand2 />} onClick={props.onPropose} disabled={busy}>
                Review this scene
              </Button>
            </div>
          </div>
        </div>
      )}

      {it.status === 'error' && (
        <div className="banner danger">
          <AlertTriangle />
          <div className="banner-body">
            <span className="banner-title">The review of this scene failed</span>
            <span className="mono">{it.error}</span>
            <div className="btn-row">
              <Button size="sm" onClick={props.onPropose} disabled={busy}>
                Try again
              </Button>
              <Button size="sm" variant="ghost" onClick={props.onReject} disabled={busy}>
                Skip this scene
              </Button>
            </div>
          </div>
        </div>
      )}

      {it.status === 'no_change' && (
        <div className="banner success">
          <CheckCircle2 />
          <div className="banner-body">
            <span className="banner-title">No change needed</span>
            <span>{it.card?.justification}</span>
          </div>
        </div>
      )}

      {it.status === 'resolved' && (
        <div className="banner info">
          <Lock />
          <div className="banner-body">
            <span className="banner-title">Kept locked</span>
            <span>The inconsistency will be noted when this step is applied.</span>
          </div>
        </div>
      )}

      {it.card?.after && it.status !== 'no_change' && (
        <div className="card flat" style={{ marginBottom: 20 }}>
          <div className="card-head" style={{ marginBottom: it.card.justification && it.kind !== 'origin' ? 6 : undefined }}>
            <h3>{it.kind === 'origin' ? 'Your edit to the scene plan' : 'Proposed scene plan'}</h3>
          </div>
          {it.card.justification && it.kind !== 'origin' && <p className="muted" style={{ marginBottom: 12 }}>{it.card.justification}</p>}
          <CardDiff before={it.card.before} after={it.card.after} facts={facts} names={names} />
          {it.card.needs_decision.length > 0 && (
            <div className="banner warning" style={{ marginTop: 12, marginBottom: 0 }}>
              <AlertTriangle />
              <div className="banner-body">
                <span className="banner-title">Needs your decision</span>
                {it.card.needs_decision.map((n, i) => (
                  <span key={i}>{n}</span>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {it.status === 'proposed' && (
        <div className="decision-bar">
          <Button variant="success" icon={<Check />} kbd="A" onClick={props.onAccept} disabled={busy}>
            Accept
          </Button>
          <Button variant="danger" icon={<X />} kbd="R" onClick={props.onReject} disabled={busy}>
            Reject
          </Button>
          <Button variant="ghost" icon={<PenLine />} onClick={props.onEdit} disabled={busy}>
            Edit, then accept
          </Button>
        </div>
      )}
      {(it.status === 'accepted' || it.status === 'rejected') && it.kind === 'card' && it.prose.status !== 'accepted' && (
        <div className="row" style={{ marginBottom: 16 }}>
          <span className="muted">{it.status === 'accepted' ? 'Plan change accepted.' : 'Plan change rejected; this scene stays as it is.'}</span>
          <Button size="sm" variant="ghost" icon={<Undo2 />} onClick={props.onReopen} disabled={busy}>
            Undo
          </Button>
        </div>
      )}

      {it.prose.status !== 'none' && (
        <div style={{ marginTop: 12 }}>
          <div className="section-title">
            The text <span className="grow" />
            {it.prose.status === 'proposed' && (
              <span className="segmented">
                <button aria-pressed={props.proseMode === 'inline'} onClick={() => props.setProseMode('inline')}>
                  One column
                </button>
                <button aria-pressed={props.proseMode === 'side'} onClick={() => props.setProseMode('side')}>
                  Side by side
                </button>
              </span>
            )}
          </div>
          {it.prose.status === 'pending' && (
            <div className="banner info">
              <PenLine />
              <div className="banner-body">
                <span className="banner-title">The text needs to follow the plan</span>
                <span>Quillgon rewrites only the passages the plan change affects, and shows you exactly what changed.</span>
                <div className="btn-row">
                  <Button size="sm" variant="primary" icon={<Wand2 />} onClick={props.onProposeProse} disabled={busy}>
                    Revise the text
                  </Button>
                  <Button size="sm" variant="ghost" onClick={props.onRejectProse} disabled={busy}>
                    Keep the text as it is
                  </Button>
                </div>
              </div>
            </div>
          )}
          {it.prose.status === 'locked' && <p className="muted">The text is locked, so the plan will change without it.</p>}
          {it.prose.status === 'proposed' && it.prose.after !== null && (
            <>
              {it.prose.summary && <p className="muted" style={{ marginBottom: 12 }}>{it.prose.summary}</p>}
              {props.proseMode === 'inline' ? <ProseDiff before={it.prose.before} after={it.prose.after} /> : <ProseSideBySide before={it.prose.before} after={it.prose.after} />}
              <div className="decision-bar">
                <Button variant="success" icon={<Check />} kbd="A" onClick={props.onAcceptProse} disabled={busy}>
                  Accept the new text
                </Button>
                <Button variant="danger" icon={<X />} kbd="R" onClick={props.onRejectProse} disabled={busy}>
                  Reject
                </Button>
              </div>
            </>
          )}
          {it.prose.status === 'accepted' && (
            <p className={cx('row')} style={{ color: 'var(--success)' }}>
              <CheckCircle2 size={15} /> New text accepted. It will be saved, and what changed in the story noted, when this step is applied.
            </p>
          )}
          {it.prose.status === 'rejected' && <p className="muted">Text kept as it is; the scene will show “Plan changed since this was written” until you revise it.</p>}
        </div>
      )}
      {it.kind === 'card' && it.status === 'no_change' && <p className="faint">Checked who knows what: {it.card?.before.mentions.map((m) => `${names(m.character)} → ${factLabel(facts, m.fact)}`).join('; ') || 'none'}</p>}
    </div>
  );
}

function EditCardDialog({ card, onClose, onSave }: { card: SceneCard; onClose: () => void; onSave: (c: SceneCard) => void }) {
  const [c, setC] = useState(card);
  return (
    <Dialog
      title={`Edit the proposal for “${card.title || 'Untitled scene'}”`}
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" icon={<Check />} onClick={() => onSave(c)}>
            Accept with edits
          </Button>
        </>
      }
    >
      <div className="stack">
        <Field label="Purpose">
          <textarea className="textarea" value={c.purpose} onChange={(e) => setC({ ...c, purpose: e.target.value })} />
        </Field>
        <Field label="What happens, step by step">
          <ListEditor items={c.beats} onChange={(beats) => setC({ ...c, beats })} />
        </Field>
        <Field label="Outcome">
          <textarea className="textarea" value={c.outcome} onChange={(e) => setC({ ...c, outcome: e.target.value })} />
        </Field>
      </div>
    </Dialog>
  );
}

/**
 * The author's instruction for this change. Every proposal is made from it, so it is asked for
 * before reviewing: "Della calls him Jordan from the scene where she finds him."
 */
function InstructionBox({ value, reviewed, onSaved }: { value: string; reviewed: boolean; onSaved: (d: RippleData) => void }) {
  const { fail } = useApp();
  const [text, setText] = useState(value);
  const [saving, setSaving] = useState(false);
  const save = async () => {
    setSaving(true);
    try {
      onSaved(await put<RippleData>('/ripple/instruction', { text }));
    } catch (e) {
      fail('Could not save the instruction')(e);
    } finally {
      setSaving(false);
    }
  };
  return (
    <div className="stack" style={{ gap: 6, marginTop: 10 }}>
      <Field label="How should the book change?" hint={reviewed ? 'Scenes already reviewed keep their proposals; review them again to use a new instruction.' : 'Optional, and best said before you review. Every scene is revised from it, the text included.'}>
        <textarea className="textarea" rows={3} value={text} onChange={(e) => setText(e.target.value)} placeholder="e.g. Della names him Jordan when she finds him, then uses his name in the lines she addresses to him. Elsewhere he stays “her brother-in-law”." />
      </Field>
      {text.trim() !== value.trim() && (
        <div>
          <Button size="sm" onClick={save} disabled={saving}>
            {saving ? 'Saving…' : 'Save instruction'}
          </Button>
        </div>
      )}
    </div>
  );
}

/** Describe a change in words and find every scene it touches, with nothing edited first. */
function ChangeAcrossBook({ onStarted }: { onStarted: (d: RippleData) => void }) {
  const { project: p, fail, toast } = useApp();
  const [text, setText] = useState('');
  const [character, setCharacter] = useState('');
  const [terms, setTerms] = useState('');
  const [found, setFound] = useState<{ terms: string[]; scenes: { scene: string; title: string; term: string | null }[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const body = useMemo(() => ({ character: character || undefined, terms: terms.split(',').map((t) => t.trim()).filter(Boolean) }), [character, terms]);
  // Show which scenes it reaches as the character or words change.
  useEffect(() => {
    if (!body.character && !body.terms.length) return setFound(null);
    const t = setTimeout(() => post<NonNullable<typeof found>>('/ripple/scan', body).then(setFound, () => setFound(null)), 300);
    return () => clearTimeout(t);
  }, [body]);
  const pick = (id: string) => {
    setCharacter(id);
    setTerms('');
  };
  const start = async () => {
    setBusy(true);
    try {
      const d = await post<RippleData>('/ripple/change', { text, ...body });
      toast({ kind: 'success', message: `${plural(d.rounds[0]?.items.length ?? 0, 'scene')} to review` });
      onStarted(d);
    } catch (e) {
      fail('Could not start the change')(e);
    } finally {
      setBusy(false);
    }
  };
  if (!p) return null;
  return (
    <div className="card stack" style={{ maxWidth: 720, margin: '0 auto 24px' }}>
      <div className="card-head">
        <h3>Change something across the book</h3>
        <span className="muted">Say what should change. Every scene that mentions it is reviewed, plan and text, and you accept or reject each one.</span>
      </div>
      <Field label="What should change?">
        <textarea className="textarea" rows={3} value={text} onChange={(e) => setText(e.target.value)} placeholder="e.g. Her brother-in-law is called Jordan. Della names him when she finds him and uses the name when she speaks to him." />
      </Field>
      <Field label="Who is it about?" hint="Finds every scene that mentions them by name, alias or relationship.">
        <select className="input" value={character} onChange={(e) => pick(e.target.value)}>
          <option value="">Nobody in particular</option>
          {p.characters.map((c) => (
            <option key={c.id} value={c.id}>
              {c.bio.name}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Words to look for" hint={found?.terms.length && !terms.trim() ? `Looking for: ${found.terms.join(', ')}. Type your own to replace them (comma separated).` : 'Comma separated.'}>
        <input className="input" value={terms} onChange={(e) => setTerms(e.target.value)} placeholder={found?.terms.join(', ') || 'e.g. brother-in-law, Jordan'} />
      </Field>
      {found && (
        <p className="muted" style={{ fontSize: 'var(--fs-caption)' }}>
          {found.scenes.length ? `Affects ${plural(found.scenes.length, 'scene')}: ${found.scenes.map((x) => x.title).join(', ')}` : 'No scene mentions that.'}
        </p>
      )}
      <div>
        <Button variant="primary" icon={<Waves />} onClick={start} disabled={busy || !text.trim() || !found?.scenes.length}>
          {busy ? 'Starting…' : 'See what this affects'}
        </Button>
      </div>
    </div>
  );
}
