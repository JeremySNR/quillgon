import { useEffect, useState } from 'react';
import { Activity, ArrowRight, Check, ChevronRight, MessageSquareText } from 'lucide-react';
import { Badge, Button, Dialog, Empty, Working } from '../components/ui';
import { useConfirm } from '../components/confirm';
import { useApp } from '../lib/app';
import { get } from '../lib/api';
import { plural } from '../lib/util';

export function FilmRead() {
  const { project, jobs, job, go, fail, refresh, toast } = useApp();
  const confirm = useConfirm();
  const p = project!;
  const film = p.film!;
  const { rhythm, voices, notes, dialogueWords, actionWords } = film.checks;
  const [speaker, setSpeaker] = useState('');
  const [filter, setFilter] = useState('all');
  const [limit, setLimit] = useState(12);
  const report = film.coverage;
  const polish = async () => {
    if (!await confirm({
      title: 'Apply winning revisions?',
      message: 'The AI will try the notes below on unlocked scenes. A change is saved only when it wins in both reading orders and keeps the script as close to the target. This uses extra AI calls. Previous drafts stay in History.',
      confirmLabel: 'Revise unlocked scenes',
    })) return;
    const result = await job<NonNullable<typeof film.polish>>('/film/polish', { apply: true }, 'Script revisions');
    await refresh();
    const count = result.decisions.filter((d) => d.decision === 'revised').length;
    toast({ kind: 'success', message: count ? plural(count, 'scene') + ' revised' : 'Original scenes kept',
      detail: count ? 'Read again to check the revised script.' : 'See the decisions in the table read.' });
  };
  const selected = notes.filter((n) => filter === 'all' || n.kind === filter);
  const scene = (id: string) => {
    const i = p.scenes.findIndex((s) => s.id === id);
    return i >= 0 ? 'Scene ' + (i + 1) + ' · ' + p.scenes[i].card.title : 'Scene removed';
  };
  if (!film.written) return (
    <Empty icon={<Activity />} title="Read the first draft" actions={<Button variant="primary" onClick={() => go(p.scenes.length ? 'build' : 'dashboard')}>{p.scenes.length ? 'Open scene plan' : 'Open film desk'}</Button>}>
      As you draft, check the layout, listen for repeated lines and review the story across scenes.
    </Empty>
  );
  return (
    <>
      <div className="page-head">
        <div>
          <span className="eyebrow">TABLE READ</span>
          <h1>{p.book.title}</h1>
          <p className="sub">{film.pages} / {film.target} pages · {plural(film.written, 'scene')} · {film.complete ? 'All scenes drafted' : 'Partial draft'}</p>
        </div>
        <Button variant="primary" icon={<MessageSquareText />} disabled={!!jobs.length} onClick={() => job('/film/read', {}, 'Table read').catch(fail('Could not read the draft'))}>
          {report ? 'Read again' : 'Run table read'}
        </Button>
      </div>
      <div className="stack lg">
        {jobs[0] && <Working job={jobs[0]} />}
        <section className="stack">
          <div className="row"><h2 className="grow">Story notes</h2>
            {report?.stale && <Badge kind="warning">Script or brief changed since this read</Badge>}</div>
          <p className="muted">{p.mode === 'offline' ? 'Practice mode uses placeholder story notes. The measurements below use your actual pages.' : 'The AI reads all drafted pages together. It looks for choices, continuity and payoffs. Each revision note links to a passage in the script.'}</p>
          {report && (
            <>
              <div className="film-coverage">
                {([['Strongest moment', report.coverage.strongest], ['Character arc', report.coverage.arc], ['Ending', report.coverage.ending]]).map(([label, text]) => (
                  <div key={label}><h3>{label}</h3><p>{text}</p></div>
                ))}
              </div>
              <div className="film-list">
                {report.coverage.priorities.map((note, i) => (
                  <button className="film-note" key={i} disabled={!film.spans[note.scene]} onClick={() => go('scene', note.scene)}>
                    <span className="eyebrow">{note.category.toUpperCase()} · {scene(note.scene)}</span>
                    <q>{note.quote}</q><span>{note.problem}</span><span className="film-direction"><ArrowRight size={15} /> {note.direction}</span>
                  </button>
                ))}
              </div>
              {p.mode !== 'offline' && film.complete && !report.stale && report.coverage.priorities.length > 0 && (
                <div><Button disabled={!!jobs.length} onClick={() => polish().catch(fail('Revisions stopped'))}>Try the notes across the script</Button></div>
              )}
            </>
          )}
          {!!film.polish?.decisions.length && <details className="film-details">
            <summary>Last revision decisions · {new Date(film.polish.at).toLocaleDateString()}</summary>
            <div className="stack">
              {film.polish.decisions.map((d) => (
                <div key={d.scene}>
                  <h3>{scene(d.scene)} · {d.decision === 'revised' ? 'Revised' : d.decision === 'skipped' ? 'Skipped' : 'Kept original'}</h3>
                  {d.reasons.map((reason, i) => <p className="muted" key={i}>{reason}</p>)}
                </div>
              ))}
            </div>
          </details>}
        </section>
        <section className="stack">
          <h2>Dialogue and action</h2>
          <div className="film-statbar">
            {[
              [rhythm.turns, 'Speaking turns'], [rhythm.median, 'Median words per turn'], [rhythm.p90, '90th percentile'], [rhythm.quick, 'Turns of 1–3 words'], [rhythm.long, 'Turns of 30+ words'],
            ].map(([value, label]) => <div key={label}><strong>{value.toLocaleString('en')}</strong>{label}</div>)}
          </div>
          <p className="muted">{plural(dialogueWords, 'spoken word')} and {plural(actionWords, 'word')} of action. {rhythm.turns ? 'A long speech can earn its time. Read it aloud and notice what the listener does.' : 'For a silent scene, check what changes in the image.'}</p>
          {!!voices.length && <details className="film-details">
            <summary>Dialogue by character</summary>
            <p className="muted">Choose a name to read one part from beginning to end. Listen for how the voice changes with different people.</p>
            <table className="film-table">
              <thead><tr><th>Character</th><th>Turns</th><th>Words</th><th>Longest turn</th></tr></thead>
              <tbody>{voices.map((v) => <tr key={v.cue}><th scope="row"><button className="film-role" onClick={() => setSpeaker(v.cue)}>{v.cue}</button></th><td>{v.turns}</td><td>{v.words}</td><td>{v.longest} words</td></tr>)}</tbody>
            </table>
          </details>}
          {speaker && <VoiceLines speaker={speaker} sceneName={scene} close={() => setSpeaker('')} />}
          {voices.length > 1 && <BlindRead key={dialogueWords + '-' + rhythm.turns} />}
        </section>
        <section className="stack">
          <div className="row">
            <h2 className="grow">Line checks</h2>
            <select className="select" style={{ width: 'auto' }} aria-label="Filter line checks" value={filter} onChange={(e) => { setFilter(e.target.value); setLimit(12); }}>
              {['all', 'format', 'story', 'continuity', 'exposition', 'rhythm', 'voice', 'repeat'].map((kind) => (
                <option key={kind} value={kind}>{kind === 'all' ? 'All checks' : kind[0].toUpperCase() + kind.slice(1)} ({notes.filter((n) => kind === 'all' || kind === n.kind).length})</option>
              ))}
            </select>
          </div>
          <p className="muted">{selected.length ? 'These are prompts for a closer listen. An echo may be deliberate. Open a scene to edit it or try a revision.' : 'No matching line checks in the current draft.'}</p>
          <div className="film-list">
            {selected.slice(0, limit).map((n, i) => (
              <button className="film-note" key={i} onClick={() => go('scene', n.scene)}>
                <span className="eyebrow">{n.kind.toUpperCase()} · {scene(n.scene)}{n.kind !== 'story' && ' · Line ' + n.line} <ChevronRight size={12} /></span>
                {n.quote && <q>{n.quote}</q>}<span>{n.message}</span>
              </button>
            ))}
          </div>
          {selected.length > limit && <Button onClick={() => setLimit(limit + 24)}>Show more</Button>}
        </section>
      </div>
    </>
  );
}

type Turn = { scene: string; speaker: string; line: string };

/** Read one part in order. Neighbours come from the same scene and are
 * shown only once, even in an uninterrupted two-person exchange. */
function VoiceLines({ speaker, sceneName, close }: { speaker: string; sceneName: (id: string) => string; close: () => void }) {
  const { go, fail } = useApp();
  const [turns, setTurns] = useState<Turn[]>();
  const [context, setContext] = useState(false);
  const [error, setError] = useState(false);
  useEffect(() => {
    let active = true;
    get<Turn[]>('/film/dialogue').then((lines) => {
      if (active) setTurns(lines);
    }, (e) => {
      if (active) { setError(true); fail('Could not read the part')(e); }
    });
    return () => { active = false; };
  }, [fail]);
  const groups = new Map<string, number[]>();
  turns?.forEach(({ speaker: name, scene }, i) => {
    const beside = (k: number) => turns[k]?.scene === scene && turns[k].speaker === speaker;
    if (name !== speaker && !(context && (beside(i - 1) || beside(i + 1)))) return;
    if (!groups.has(scene)) groups.set(scene, []);
    groups.get(scene)!.push(i);
  });
  return (
    <Dialog title={'Read the part of ' + speaker} onClose={close} footer={
      <Button onClick={close}>Back to table read</Button>
    }>
      <label className="film-check"><input type="checkbox" checked={context} onChange={(e) => setContext(e.target.checked)} />
        <span>Show surrounding dialogue<small>Include the turns immediately before and after each speech in the same scene.</small></span>
      </label>
      {error ? <p>Close and reopen the part to try again.</p> : !turns ? <Working fallback="Loading dialogue…" /> :
        [...groups].map(([id, indexes]) => <section key={id} className="film-role-lines">
          <div className="row"><h3 className="grow">{sceneName(id)}</h3>
            <Button size="sm" onClick={() => go('scene', id)}>Open scene</Button>
          </div>
          {indexes.map((i, k) => {
            const t = turns[i];
            return <div key={i} className={t.speaker === speaker ? 'part' : 'reply'}>
              {context && <>
                {k > 0 && indexes[k - 1] !== i - 1 && <p aria-label="Other speech omitted">…</p>}
                <span className="eyebrow">{t.speaker}</span>
              </>}
              <p className="film-speech">{t.line}</p>
            </div>;
          })}
        </section>)}
    </Dialog>
  );
}

/** Leave the judgment to a listener. Skip very short replies, where context is most of the work. */
function BlindRead() {
  const { go, fail } = useApp();
  const [lines, setLines] = useState<Turn[]>();
  const [at, setAt] = useState(0);
  const [revealed, show] = useState(false);
  const [busy, setBusy] = useState(false);
  const begin = async () => {
    setBusy(true);
    try {
      // Use the actual dialogue, without pagination, continuation cues or line wraps.
      const turns = (await get<Turn[]>('/film/dialogue')).filter((t) => t.line.split(/\s+/).length >= 4);
      for (let i = turns.length - 1; i > 0; i--) {
        const k = Math.floor(Math.random() * (i + 1));
        [turns[i], turns[k]] = [turns[k], turns[i]];
      }
      setLines(turns);
    } finally { setBusy(false); }
  };
  const turn = lines?.[at];
  return (
    <div className="film-ears stack">
      <h3>Can you hear who said it?</h3>
      {!turn ? <>
        <p className="muted">{lines ? lines.length ? 'You’ve heard every line in this sample.' : 'The script has no replies of four words or more.' : 'Read a line aloud with the name covered. Listen for a choice of words or a rhythm that could belong to only one person.'}</p>
        <div><Button disabled={busy} onClick={() => { setAt(0); show(false); begin().catch(fail('Could not load dialogue')); }}>Hide the cues</Button></div>
      </> : <>
        <p className="film-speech">{turn.line}</p>
        <div className="row">
          {revealed ? <>
            <Badge kind="success" icon={<Check />}>{turn.speaker}</Badge>
            <Button size="sm" onClick={() => go('scene', turn.scene)}>Open scene</Button>
          </> : <Button size="sm" onClick={() => show(true)}>Reveal speaker</Button>}
          <Button size="sm" variant="ghost" onClick={() => { show(false); setAt(at + 1); }}>Next line →</Button>
        </div>
      </>}
    </div>
  );
}
