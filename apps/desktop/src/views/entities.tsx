import { useEffect, useMemo, useState } from 'react';
import { Check, Plus, Spline, Users, Waves, MapPin, Heart, Target, Skull } from 'lucide-react';
import { post, put } from '../lib/api';
import { useApp } from '../lib/app';
import type { CharacterEntry, ImpactResult, StateSnapshot, Thread } from '../lib/types';
import { factLabel, hue, plural } from '../lib/util';
import { Avatar, Badge, Button, Chip, Drawer, Empty, Field, ListEditor, Segmented } from '../components/ui';
import { Ledger } from './ledger';

const THREAD_STATUS: Record<string, string> = { planned: 'Planned', open: 'Open', 'paid-off': 'Paid off', dropped: 'Dropped' };

/** After an edit that has an impact, offer the ripple. */
function useRippleOffer() {
  const { toast, go, refresh } = useApp();
  return (r: { change: unknown; impact: ImpactResult | null }, saved: string) => {
    refresh();
    const n = r.impact?.impacts.filter((i) => i.hop <= 2).length ?? 0;
    if (!n) return toast({ kind: 'success', message: saved, detail: 'No scene is affected.' });
    toast({
      kind: 'warning',
      message: `${saved}: ${plural(n, 'scene')} affected`,
      detail: r.impact!.description,
      action: { label: 'See what else this affects', run: () => post('/ripple/start', { change: r.change }).then(() => go('ripple')) },
    });
  };
}

// ------------------------------------------------------------------ threads

export function Threads({ id }: { id?: string }) {
  const { project: p, go } = useApp();
  const offer = useRippleOffer();
  const [editing, setEditing] = useState<Thread | null>(null);
  const tab = id === 'ledger' ? 'ledger' : 'threads';
  useEffect(() => {
    if (id && id !== 'ledger' && p) setEditing(p.threads.find((t) => t.id === id) ?? null);
  }, [id, p?.threads]);
  if (!p) return null;
  const order = p.scenes.map((s) => s.id);
  const life = !!p.life;
  const kindLabel: Record<string, string> = life ? { mystery: 'Question', arc: 'Theme', 'setup-payoff': 'Motif', relationship: 'Relationship' } : { mystery: 'Mystery', arc: 'Arc', 'setup-payoff': 'Setup and payoff', relationship: 'Relationship' };
  return (
    <div className="page">
      <div className="page-inner wide">
        <div className="page-head">
          <div>
            <h1>{life ? 'Themes' : 'Threads'}</h1>
            <p className="sub">{life ? 'What the book keeps coming back to: a person, an object, a question, a way of seeing things, and where each returns.' : 'Mysteries, arcs, promises and relationships, and where each one is set up and paid off.'}</p>
          </div>
          <div className="actions">
            {!life && <Segmented
              value={tab}
              onChange={(v) => go('threads', v === 'ledger' ? 'ledger' : undefined)}
              options={[
                { value: 'threads', label: `Threads · ${p.threads.length}` },
                { value: 'ledger', label: <span className="row" style={{ gap: 6 }}>Setups and payoffs · {p.obligations.length}{p.obligationIssues.length > 0 && <span className="dot-warn" />}</span> },
              ]}
            />}
            {tab === 'threads' && <Button icon={<Plus />} onClick={() => setEditing({ id: '', title: '', kind: life ? 'arc' : 'setup-payoff', description: '', setup_scene: null, payoff_scene: null, setup_chapter: null, payoff_chapter: null, status: 'open', beats: [] })}>
              {life ? 'New theme' : 'New thread'}
            </Button>}
          </div>
        </div>
        {tab === 'ledger' && !life ? (
          <Ledger onOffer={offer} />
        ) : !p.threads.length ? (
          <Empty icon={<Spline />} title={life ? 'No themes yet' : 'No threads yet'}>
            {life ? 'Add the things your book keeps returning to, and mark the scenes where each comes back.' : 'Threads come from the structure you pick in Story planning, or you can add your own.'}
          </Empty>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>{life ? 'Theme' : 'Thread'}</th>
                <th>Kind</th>
                <th>Set up</th>
                <th>Paid off</th>
                <th>Status</th>
                <th>Across the book</th>
              </tr>
            </thead>
            <tbody>
              {p.threads.map((t) => {
                const touched = new Set(p.scenes.filter((s) => s.card.threads_touched.includes(t.id)).map((s) => s.id));
                return (
                  <tr key={t.id} onClick={() => go('threads', t.id)}>
                    <td>
                      <Chip id={t.id}>{t.title || t.id}</Chip>
                      <div className="faint" style={{ fontSize: 'var(--fs-label)', marginTop: 4, maxWidth: 360 }}>{t.description}</div>
                    </td>
                    <td className="muted">{kindLabel[t.kind]}</td>
                    <td>{t.setup_scene ? <SceneLink id={t.setup_scene} /> : <span className="faint">—</span>}</td>
                    <td>{t.payoff_scene ? <SceneLink id={t.payoff_scene} /> : <span className="faint">—</span>}</td>
                    <td>
                      <Badge kind={t.status === 'paid-off' ? 'success' : t.status === 'dropped' ? 'danger' : t.status === 'open' ? 'accent' : 'outline'}>{THREAD_STATUS[t.status] ?? t.status}</Badge>
                    </td>
                    <td>
                      <div className="strip" style={{ '--h': hue(t.id) } as React.CSSProperties} aria-label={`Touches ${touched.size} scenes`}>
                        {order.map((s, i) => (
                          <span key={s} className={`${touched.has(s) ? 'on' : ''} ${s === t.setup_scene || s === t.payoff_scene ? 'end' : ''}`} title={`Scene ${i + 1}`} />
                        ))}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
      {editing && <ThreadDrawer thread={editing} onClose={() => (setEditing(null), id && go('threads'))} />}
    </div>
  );
}

function SceneLink({ id }: { id: string }) {
  const { project: p, go } = useApp();
  const n = p?.scenes.findIndex((x) => x.id === id) ?? -1;
  const s = p?.scenes[n];
  return (
    <a href={`#/scene/${id}`} onClick={(e) => (e.stopPropagation(), e.preventDefault(), go('scene', id))}>
      {n >= 0 && <span className="faint">Scene {n + 1}</span>} {s?.card.title}
    </a>
  );
}

function ThreadDrawer({ thread, onClose }: { thread: Thread; onClose: () => void }) {
  const { project: p } = useApp();
  const offer = useRippleOffer();
  const [t, setT] = useState(thread);
  const isNew = !thread.id;
  const save = async () => {
    const id = t.id || t.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'thread';
    const r = await put(`/threads/${id}`, { thread: { ...t, id } });
    offer(r, isNew ? 'Thread added' : 'Thread saved');
    onClose();
  };
  const sceneOpts = p!.scenes.map((s, i) => (
    <option key={s.id} value={s.id}>
      Scene {i + 1}: {s.card.title}
    </option>
  ));
  return (
    <Drawer
      title={isNew ? 'New thread' : t.title || t.id}
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" icon={<Check />} onClick={save} disabled={!t.title.trim()}>
            Save
          </Button>
        </>
      }
    >
      <div className="stack lg">
        <Field label="Title">
          <input className="input" value={t.title} onChange={(e) => setT({ ...t, title: e.target.value })} />
        </Field>
        <div className="grid-2">
          <Field label="Kind">
            <select className="select" value={t.kind} onChange={(e) => setT({ ...t, kind: e.target.value as Thread['kind'] })}>
              <option value="mystery">Mystery</option>
              <option value="arc">Arc</option>
              <option value="setup-payoff">Setup and payoff</option>
              <option value="relationship">Relationship</option>
            </select>
          </Field>
          <Field label="Status">
            <select className="select" value={t.status} onChange={(e) => setT({ ...t, status: e.target.value as Thread['status'] })}>
              <option value="planned">Planned</option>
              <option value="open">Open</option>
              <option value="paid-off">Paid off</option>
              <option value="dropped">Dropped</option>
            </select>
          </Field>
        </div>
        <Field label="What it is">
          <textarea className="textarea" value={t.description} onChange={(e) => setT({ ...t, description: e.target.value })} />
        </Field>
        <div className="grid-2">
          <Field label="Set up in">
            <select className="select" value={t.setup_scene ?? ''} onChange={(e) => setT({ ...t, setup_scene: e.target.value || null })}>
              <option value="">—</option>
              {sceneOpts}
            </select>
          </Field>
          <Field label="Paid off in">
            <select className="select" value={t.payoff_scene ?? ''} onChange={(e) => setT({ ...t, payoff_scene: e.target.value || null })}>
              <option value="">—</option>
              {sceneOpts}
            </select>
          </Field>
        </div>
        {t.beats.length > 0 && (
          <Field label="Steps along the way">
            <div className="list">
              {t.beats.map((b, i) => (
                <div className="list-item" key={i} style={{ cursor: 'default' }}>
                  {p!.scenes.some((s) => s.id === b.scene) && <span className="faint">Scene {p!.scenes.findIndex((s) => s.id === b.scene) + 1}</span>}
                  <span className="grow">{b.note}</span>
                </div>
              ))}
            </div>
          </Field>
        )}
        {!isNew && <p className="faint">Saving checks which scenes depend on this thread and offers to show the knock-on changes if any do.</p>}
      </div>
    </Drawer>
  );
}

// ------------------------------------------------------------------ characters

export function Characters({ id }: { id?: string }) {
  const { project: p, go } = useApp();
  const [editing, setEditing] = useState<CharacterEntry | null>(null);
  const sel = p?.characters.find((c) => c.id === id) ?? p?.characters[0];
  if (!p) return null;
  if (!p.characters.length)
    return (
      <div className="page">
        <Empty icon={<Users />} title={p.life ? 'No people yet' : 'No characters yet'}>
          {p.life ? 'People are filed from your sessions as you mention them.' : 'The cast comes with the structure you pick in Story planning.'}
        </Empty>
      </div>
    );
  return (
    <div className="page">
      <div className="page-inner wide">
        <div className="page-head">
          <div>
            <h1>{p.life ? 'People' : 'Characters'}</h1>
            <p className="sub">
              {p.life
                ? 'The real people in the book: how they relate to you, whether they are living, how they are named, and whether they know they are in it.'
                : 'Who they are, how they sound, and what they know when. Click any square in the grid to change what someone knows at that point; the book will be checked for knock-on changes.'}
            </p>
          </div>
        </div>
        <div className="char-grid">
          {p.characters.map((c) => (
            <button key={c.id} className="char-card" aria-pressed={sel?.id === c.id} onClick={() => go('characters', c.id)}>
              <Avatar id={c.id} name={c.bio.name} size="lg" />
              <span>
                <div className="n">{c.bio.name}</div>
                <div className="r">{p.life ? c.bio.relationship || c.bio.role : c.bio.role}</div>
                <div className="r">{plural(p.scenes.filter((s) => s.card.characters.includes(c.id)).length, 'scene')}</div>
              </span>
            </button>
          ))}
        </div>
        {sel && <CharacterDetail c={sel} onEdit={() => setEditing(sel)} />}
      </div>
      {editing && <CharacterDrawer c={editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

function CharacterDetail({ c, onEdit }: { c: CharacterEntry; onEdit: () => void }) {
  const { project: p, go } = useApp();
  const offer = useRippleOffer();
  const order = p!.scenes.map((s) => s.id);
  const present = new Set(p!.scenes.filter((s) => s.card.characters.includes(c.id)).map((s) => s.id));

  // Knowledge at the end of each scene: the latest snapshot at or before it.
  const at = useMemo(() => {
    const m = new Map<string, { snap: StateSnapshot; own: boolean } | null>();
    let last: StateSnapshot | null = null;
    for (const s of order) {
      if (c.state[s]) last = c.state[s];
      m.set(s, last ? { snap: last, own: !!c.state[s] } : null);
    }
    return m;
  }, [c, order.join()]);
  const facts = useMemo(() => {
    const ids = new Set<string>();
    for (const snap of Object.values(c.state)) snap.knows.forEach((f) => ids.add(f));
    for (const s of p!.scenes) s.card.mentions.filter((m) => m.character === c.id).forEach((m) => ids.add(m.fact));
    return [...ids];
  }, [c, p]);
  const firstKnown = (f: string) => order.find((s) => at.get(s)?.snap.knows.includes(f));
  facts.sort((a, b) => order.indexOf(firstKnown(a) ?? 'zzz') - order.indexOf(firstKnown(b) ?? 'zzz'));

  const toggle = async (scene: string, fact: string) => {
    const cur = at.get(scene)?.snap ?? { knows: [], wants: '', feels: {}, location: null, alive: true };
    const knows = cur.knows.includes(fact) ? cur.knows.filter((f) => f !== fact) : [...cur.knows, fact];
    const r = await put(`/characters/${c.id}/state/${scene}`, { snapshot: { ...cur, knows } });
    offer(r, `${c.bio.name.split(' ')[0]} ${cur.knows.includes(fact) ? 'no longer knows' : 'now knows'} this by the end of scene ${order.indexOf(scene) + 1}`);
  };

  const timeline = order.filter((s) => c.state[s]);
  return (
    <div className="stack lg">
      <div className="two-col">
        <div className="card">
          <div className="row" style={{ marginBottom: 14 }}>
            <Avatar id={c.id} name={c.bio.name} size="xl" />
            <div className="grow">
              <h2 className="serif" style={{ fontSize: 'var(--fs-title-m)' }}>{c.bio.name}</h2>
              <div className="muted">{p!.life ? [c.bio.relationship || c.bio.role, c.bio.living === false ? `died ${c.bio.died || ''}`.trim() : c.bio.living ? 'living' : '', c.bio.born ? `born ${c.bio.born}` : ''].filter(Boolean).join(' · ') : c.bio.role}</div>
              {p!.life && (
                <div className="row wrap" style={{ marginTop: 6 }}>
                  <Badge kind={c.bio.naming && c.bio.naming !== 'real' ? 'info' : 'outline'}>{c.bio.naming === 'pseudonym' ? 'Pseudonym' : c.bio.naming === 'composite' ? 'Composite' : 'Real name'}</Badge>
                  <Badge kind={c.bio.consent === 'approved' || c.bio.consent === 'not-needed' ? 'success' : c.bio.consent === 'objected' ? 'danger' : 'warning'}>{CONSENT_LABEL[c.bio.consent ?? 'not-asked']}</Badge>
                  {c.bio.sensitive && <Badge kind="warning">Sensitive</Badge>}
                </div>
              )}
            </div>
            <Button onClick={onEdit}>Edit</Button>
          </div>
          {c.bio.background && <p className="serif" style={{ fontSize: 15, lineHeight: 1.6, marginBottom: 12 }}>{c.bio.background}</p>}
          {c.bio.goals.length > 0 && (
            <div className="row wrap">
              {c.bio.goals.map((g) => (
                <Badge key={g} kind="outline" icon={<Target />}>
                  {g}
                </Badge>
              ))}
            </div>
          )}
        </div>
        <div className="card">
          <div className="card-head">
            <h3>{p!.life ? 'How they talked' : 'How they speak'}</h3>
          </div>
          <div className="stack">
            {c.voice.speech_patterns.length > 0 && <div className="muted">{c.voice.speech_patterns.join(' · ')}</div>}
            {c.voice.sample_lines.map((l, i) => (
              <div key={i} className="quote">“{l}”</div>
            ))}
            {c.voice.avoid.length > 0 && <div className="faint">Never: {c.voice.avoid.join(', ')}</div>}
          </div>
        </div>
      </div>

      {p!.life && <PersonStories id={c.id} />}

      {!p!.life && <div className="card" style={{ overflowX: 'auto' }}>
        <div className="card-head">
          <h3>What {c.bio.name.split(' ')[0]} knows, scene by scene</h3>
          <span className="faint" style={{ fontSize: 'var(--fs-label)' }}>Filled = knows by the end of that scene. Outlined = not in the scene.</span>
        </div>
        {facts.length ? (
          <table className="matrix">
            <thead>
              <tr>
                <th />
                {order.map((s, i) => (
                  <th key={s} className="mono" title={`Scene ${i + 1}`} style={{ color: present.has(s) ? 'var(--text-2)' : undefined }}>
                    {i + 1}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {facts.map((f) => (
                <tr key={f}>
                  <th className="fact" title={factLabel(p!.facts, f)}>
                    {factLabel(p!.facts, f)}
                  </th>
                  {order.map((s, i) => {
                    const knows = at.get(s)?.snap.knows.includes(f);
                    const before = i > 0 && at.get(order[i - 1])?.snap.knows.includes(f);
                    const cls = knows ? (before ? 'k' : 'learn') : present.has(s) ? '' : 'none';
                    return (
                      <td key={s} className={cls}>
                        {present.has(s) && <button aria-label={`${knows ? 'Forget' : 'Learn'} in scene ${i + 1}`} title={`Scene ${i + 1}: ${knows ? 'knows' : 'does not know'}. Click to change.`} onClick={() => toggle(s, f)} />}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className="muted">Nothing recorded yet. It fills in as scenes are written and checked for what changed.</p>
        )}
      </div>}

      {timeline.length > 0 && !p!.life && (
        <div className="card">
          <div className="card-head">
            <h3>Where they are, what they want</h3>
          </div>
          <div className="list">
            {timeline.map((s) => {
              const snap = c.state[s];
              const sc = p!.scenes.find((x) => x.id === s);
              return (
                <button key={s} className="list-item" onClick={() => go('scene', s)}>
                  <span className="mono faint" style={{ width: 40 }} title={`Scene ${order.indexOf(s) + 1}`}>{order.indexOf(s) + 1}</span>
                  <span className="grow">
                    <div className="primary-text">{sc?.card.title}</div>
                    <div className="secondary-text row" style={{ gap: 12 }}>
                      {snap.location && (
                        <span className="row" style={{ gap: 4 }}>
                          <MapPin size={12} /> {p!.locations.find((l) => l.id === snap.location)?.name ?? snap.location}
                        </span>
                      )}
                      {snap.wants && (
                        <span className="row" style={{ gap: 4 }}>
                          <Target size={12} /> {snap.wants}
                        </span>
                      )}
                    </div>
                  </span>
                  <span className="end">
                    {Object.entries(snap.feels).slice(0, 3).map(([o, v]) => (
                      <span key={o} className="row faint" style={{ gap: 4, fontSize: 'var(--fs-caption)' }}>
                        <Heart size={11} /> {v} → {p!.characters.find((x) => x.id === o)?.bio.name ?? o}
                      </span>
                    ))}
                    {!snap.alive && <Badge kind="danger" icon={<Skull />}>Dead</Badge>}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

const CONSENT_LABEL: Record<string, string> = { 'not-asked': 'Not asked', asked: 'Asked', approved: 'Agreed to be in it', objected: 'Objected', 'not-needed': 'No need to ask' };

/** Life stories: the stories a person is in, from the interviews. */
function PersonStories({ id }: { id: string }) {
  const { project: p, go } = useApp();
  const stories = p!.life!.stories.filter((s) => s.people.includes(id));
  return (
    <div className="card">
      <div className="card-head">
        <h3>In your stories</h3>
      </div>
      {stories.length ? (
        <div className="list">
          {stories.map((s) => (
            <button key={s.id} className="list-item" onClick={() => go('sessions')}>
              <span className="mono faint" style={{ width: 52 }}>{s.when}</span>
              <span className="grow">
                <div className="primary-text">{s.title}</div>
                <div className="secondary-text">{s.quotes.find((q) => q.who === id)?.text ?? s.summary}</div>
              </span>
            </button>
          ))}
        </div>
      ) : (
        <p className="muted">Not in a story yet. Mention them in a session and the ghostwriter will ask about them.</p>
      )}
    </div>
  );
}

function CharacterDrawer({ c, onClose }: { c: CharacterEntry; onClose: () => void }) {
  const offer = useRippleOffer();
  const { project: p } = useApp();
  const life = !!p?.life;
  const [bio, setBio] = useState(c.bio);
  const [voice, setVoice] = useState(c.voice);
  const save = async () => {
    const r = await put(`/characters/${c.id}`, { bio, voice });
    offer(r, `${bio.name} saved`);
    onClose();
  };
  return (
    <Drawer
      title={c.bio.name}
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" icon={<Waves />} onClick={save}>
            Save and check knock-on changes
          </Button>
        </>
      }
    >
      <div className="stack lg">
        <div className="grid-2">
          <Field label="Name">
            <input className="input" value={bio.name} onChange={(e) => setBio({ ...bio, name: e.target.value })} />
          </Field>
          {life ? (
            <Field label="Who they are to you">
              <input className="input" value={bio.relationship ?? ''} placeholder="Dad, workmate at Burton's…" onChange={(e) => setBio({ ...bio, relationship: e.target.value })} />
            </Field>
          ) : (
            <Field label="Role">
              <input className="input" value={bio.role} onChange={(e) => setBio({ ...bio, role: e.target.value })} />
            </Field>
          )}
        </div>
        {life && (
          <div className="grid-2">
            <Field label="Living?">
              <select className="select" value={bio.living === true ? 'yes' : bio.living === false ? 'no' : ''} onChange={(e) => setBio({ ...bio, living: e.target.value === 'yes' ? true : e.target.value === 'no' ? false : null })}>
                <option value="">Not sure</option>
                <option value="yes">Living</option>
                <option value="no">Died</option>
              </select>
            </Field>
            <Field label="Born / died">
              <div className="row">
                <input className="input" value={bio.born ?? ''} placeholder="1921" aria-label="Born" onChange={(e) => setBio({ ...bio, born: e.target.value })} />
                <input className="input" value={bio.died ?? ''} placeholder="1983" aria-label="Died" onChange={(e) => setBio({ ...bio, died: e.target.value })} />
              </div>
            </Field>
            <Field label="In the book as" hint="A pseudonym or composite is mentioned in the author's note.">
              <select className="select" value={bio.naming ?? 'real'} onChange={(e) => setBio({ ...bio, naming: e.target.value as typeof bio.naming })}>
                <option value="real">Their real name</option>
                <option value="pseudonym">A pseudonym</option>
                <option value="composite">A composite of several people</option>
              </select>
            </Field>
            <Field label="Do they know they are in it?">
              <select className="select" value={bio.consent ?? 'not-asked'} onChange={(e) => setBio({ ...bio, consent: e.target.value as typeof bio.consent })}>
                {Object.entries(CONSENT_LABEL).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </Field>
            <label className="row">
              <input type="checkbox" checked={!!bio.sensitive} onChange={(e) => setBio({ ...bio, sensitive: e.target.checked })} /> Handle with care: keep them out of drafts until I say
            </label>
          </div>
        )}
        <Field label={life ? 'What to know about them' : 'Background'}>
          <textarea className="textarea prose" rows={5} value={bio.background} onChange={(e) => setBio({ ...bio, background: e.target.value })} />
        </Field>
        {!life && (
          <Field label="Goals">
            <ListEditor items={bio.goals} onChange={(goals) => setBio({ ...bio, goals })} numbered={false} />
          </Field>
        )}
        <div className="section-title">{life ? 'How they talked' : 'How they speak'}</div>
        <Field label="Speech patterns">
          <ListEditor items={voice.speech_patterns} onChange={(speech_patterns) => setVoice({ ...voice, speech_patterns })} numbered={false} />
        </Field>
        <Field label="Sample lines" hint="Lines they would really say. Their dialogue is checked against these.">
          <ListEditor items={voice.sample_lines} onChange={(sample_lines) => setVoice({ ...voice, sample_lines })} numbered={false} />
        </Field>
        <Field label="Never says or does">
          <ListEditor items={voice.avoid} onChange={(avoid) => setVoice({ ...voice, avoid })} numbered={false} />
        </Field>
      </div>
    </Drawer>
  );
}
