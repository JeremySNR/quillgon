import { useEffect, useState } from 'react';
import { ArrowLeft, BookOpen, FolderOpen, Feather, ArrowRight, Clock } from 'lucide-react';
import { get, post } from '../lib/api';
import { useApp } from '../lib/app';
import { ago } from '../lib/util';
import { Badge, Button, Field, Segmented } from '../components/ui';
import { ThemeToggle } from '../components/shell';
import { ApiKeyCard } from '../components/api-key';

type Kind = 'novel' | 'life-story' | 'memoir' | 'screenplay';
const KINDS: { value: Kind; label: string; desc: string }[] = [
  { value: 'novel', label: 'Fiction', desc: 'A novel, novella or short story' },
  { value: 'screenplay', label: 'A screenplay', desc: 'Develop a film, scene by scene' },
  { value: 'life-story', label: 'A life story', desc: 'A whole life, gathered by interview' },
  { value: 'memoir', label: 'A memoir', desc: 'One part of a life, told with hindsight' },
];

export function Welcome() {
  const { project, refresh, toast, go, fail } = useApp();
  const [recent, setRecent] = useState<{ dir: string; title: string; opened: string; kind?: Kind }[]>([]);
  const [kind, setKind] = useState<Kind>('novel');
  const [subject, setSubject] = useState<'self' | 'other'>('self');
  const [subjectName, setSubjectName] = useState('');
  const [audience, setAudience] = useState<'family' | 'public'>('family');
  const [born, setBorn] = useState('');
  const [title, setTitle] = useState('');
  const [dir, setDir] = useState('');
  const film = kind === 'screenplay';
  const life = kind === 'life-story' || kind === 'memoir';
  const folder = film ? 'Screenplays' : life ? 'Books' : 'Novels';
  const [pages, setPages] = useState('100');
  const [premise, setPremise] = useState('');
  const [genre, setGenre] = useState('');
  const valid = !!title.trim() && (!film || (Number.isInteger(+pages) && +pages >= 1 && +pages <= 180));
  const [words, setWords] = useState(12000);
  const [form, setForm] = useState('');
  const direct = kind === 'novel' && !!form;
  const [lifeWords, setLifeWords] = useState(50000);
  const [provider, setProvider] = useState('openai');
  const [openPath, setOpenPath] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    get('/health').then((h) => setRecent(h.recent ?? []), fail('Could not reach the Quillgon server'));
  }, []);

  const open = async (d: string) => {
    setBusy(true);
    try {
      await post('/open', { dir: d });
      await refresh();
      go('dashboard');
    } catch (e) {
      toast({ kind: 'error', message: 'Could not open that folder', detail: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };
  const create = async () => {
    if (!valid || busy) return;
    setBusy(true);
    try {
      await post('/init', {
        title,
        dir: dir || `~/${folder}/${title.replace(/[^\w\s-]/g, '').trim().replace(/\s+/g, '-')}`,
        ...(direct ? { adaptive_form: form } : { target_words: life ? lifeWords : words }),
        offline: provider === 'offline',
        codex: provider === 'codex',
        kind,
        ...(film ? { screenplay: { pages: +pages }, genre: genre.trim(), premise: premise.trim() } : {}),
        ...(life ? { subject, subject_name: subject === 'other' ? subjectName.trim() : '', audience, born: born.trim() } : {}),
      });
      // Load the new project before navigating so the previous project's
      // brief is never mounted against the new project on the server.
      await refresh();
      if (direct) go('settings', 'adaptive');
      else go(film ? 'dashboard' : life ? 'sessions' : 'build');
    } catch (e) {
      toast({ kind: 'error', message: film ? 'Could not create the screenplay' : 'Could not create the book', detail: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };
  const sample = async () => {
    setBusy(true);
    try {
      await post('/open-sample');
      await refresh();
      go('dashboard');
    } catch (e) {
      toast({ kind: 'error', message: 'Could not open the sample', detail: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };
  const choose = async () => {
    const d = await window.quillgon?.chooseFolder?.().catch(fail('Could not choose a folder'));
    if (d) open(d);
  };

  return (
    <div className="welcome">
      <div className="welcome-theme">
        {project && (
          <Button variant="ghost" size="sm" icon={<ArrowLeft />} onClick={() => go('dashboard')}>
            Back to {project.book.title}
          </Button>
        )}
        <ThemeToggle />
      </div>
      <div className="welcome-inner">
        <div style={{ display: 'grid', placeItems: 'center', marginBottom: 20 }}>
          <span className="brand-mark" style={{ width: 52, height: 52, borderRadius: 14 }}>
            <Feather size={36} strokeWidth={1.4} />
          </span>
        </div>
        <h1>Quillgon</h1>
        <p className="tag">Write a book or screenplay with an AI writing partner, from the first idea to the last page.</p>
        <div className="welcome-grid">
          <div className="card">
            <h3>Start a new project</h3>
            <p className="muted" style={{ lineHeight: 1.55, marginBottom: 12 }}>{film ? 'Start with a film idea or import an existing Fountain script after creating the project.' : life ? 'Give the book a working title. You can start the interview when you’re ready.' : 'Give your story a working title. You can develop a plan or write directly from an idea.'}</p>
            <div className="stack">
              <Field label="What are you writing?">
                <div className="kinds" role="radiogroup" aria-label="Kind of project">
                  {KINDS.map((k) => (
                    <button key={k.value} type="button" role="radio" aria-checked={kind === k.value} className="kind" onClick={() => setKind(k.value)}>
                      <span className="kind-name">{k.label}</span>
                      <span className="kind-desc">{k.desc}</span>
                    </button>
                  ))}
                </div>
              </Field>
              {life && (
                <>
                  <Field label="Whose story is it?" hint={subject === 'other' ? 'The ghostwriter will interview them, and write in their voice.' : 'The ghostwriter will interview you, and write in your voice.'}>
                    <Segmented value={subject} options={[{ value: 'self', label: 'Mine' }, { value: 'other', label: 'Someone else’s' }]} onChange={setSubject} />
                  </Field>
                  {subject === 'other' && (
                    <Field label="Their name">
                      <input className="input" value={subjectName} onChange={(e) => setSubjectName(e.target.value)} placeholder="Margaret Ellis" />
                    </Field>
                  )}
                  <div className="grid-2">
                    <Field label="Who is it for?">
                      <Segmented value={audience} options={[{ value: 'family', label: 'Family' }, { value: 'public', label: 'Publishing it' }]} onChange={setAudience} />
                    </Field>
                    <Field label="Year of birth" hint="Optional; for ages on the timeline.">
                      <input className="input" value={born} onChange={(e) => setBorn(e.target.value)} placeholder="1948" inputMode="numeric" />
                    </Field>
                  </div>
                </>
              )}
              <Field label="Title">
                <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Your title" autoFocus onKeyDown={(e) => e.key === 'Enter' && create()} />
              </Field>
              {film ? (
                <>
                  <div className="grid-2">
                    <Field label="Script pages" hint="1 to 180, excluding the title page">
                      <input className="input" type="number" min="1" max="180" value={pages} onChange={(e) => setPages(e.target.value)} />
                    </Field>
                    <Field label="Genre" hint="Optional">
                      <input className="input" value={genre} onChange={(e) => setGenre(e.target.value)} placeholder="e.g. Legal drama" />
                    </Field>
                  </div>
                  <Field label="Film idea" hint="You can develop it on the film desk.">
                    <textarea className="input" rows={3} value={premise} onChange={(e) => setPremise(e.target.value)} placeholder="Who wants what, and what stands in the way?" />
                  </Field>
                </>
              ) : kind === 'novel' ? (
                <Field label="How would you like to start?" hint={direct ? 'Set a writing allowance and enter the idea next. Nothing starts automatically.' : 'These estimates guide the plan. You can change them later.'}>
                  <select className="select" aria-label="How would you like to start?" value={form || words} onChange={(e) => {
                    const value = e.target.value;
                    if (Number(value)) { setWords(Number(value)); setForm(''); }
                    else setForm(value);
                  }}>
                    <optgroup label="Write from an idea · experimental">
                      <option value="story">Short story · flexible length</option>
                      <option value="novella">Novella · flexible length</option>
                      <option value="novel">Novel · flexible length</option>
                    </optgroup>
                    <optgroup label="Start with a plan">
                      <option value={12000}>Novella · about 50 pages (12,000 words)</option>
                      <option value={40000}>Short novel · about 160 pages (40,000 words)</option>
                      <option value={80000}>Novel · about 320 pages (80,000 words)</option>
                      <option value={110000}>Long novel · about 440 pages (110,000 words)</option>
                    </optgroup>
                  </select>
                </Field>
              ) : (
                <Field label="How long should it be?" hint="A guide for planning, not a limit. You can change it later.">
                  <select className="select" value={lifeWords} onChange={(e) => setLifeWords(Number(e.target.value))}>
                    <option value={25000}>A family book · about 100 pages (25,000 words)</option>
                    <option value={50000}>A memoir · about 200 pages (50,000 words)</option>
                    <option value={80000}>A full autobiography · about 320 pages (80,000 words)</option>
                  </select>
                </Field>
              )}
              {provider === 'openai' && <ApiKeyCard provider="openai" compact />}
              <details className="advanced">
                <summary>More options</summary>
                <div className="stack">
                  <Field label="Where the AI comes from" hint={provider === 'codex' ? 'Sign in to ChatGPT with “codex login” on this computer first. Your plan’s limits apply.' : provider === 'offline' ? 'No AI and no cost: Quillgon fills in placeholder text so you can look around.' : 'The usual choice: you pay OpenAI for what you use.'}>
                    <select className="select" value={provider} onChange={(e) => setProvider(e.target.value)}>
                      <option value="openai">OpenAI, with your own key</option>
                      <option value="codex">A ChatGPT plan, through Codex</option>
                      <option value="offline">Practice mode (no AI)</option>
                    </select>
                  </Field>
                  <Field label="Where to save it" hint={`Leave empty to save in ${folder} in your home folder.`}>
                    <input className="input" value={dir} onChange={(e) => setDir(e.target.value)} placeholder={`~/${folder}/${title.replace(/\s+/g, '-') || 'my-book'}`} />
                  </Field>
                </div>
              </details>
              <Button variant="primary" size="lg" disabled={!valid || busy} onClick={create} icon={<Feather />}>
                {film ? 'Create screenplay' : 'Create book'}
              </Button>
            </div>
          </div>
          <div className="stack">
            <div className="card">
              <h3>Open a project</h3>
              {recent.length > 0 && (
                <div className="list" style={{ marginBottom: 12 }}>
                  {recent.slice(0, 5).map((r) => (
                    <button key={r.dir} className="list-item" onClick={() => open(r.dir)} disabled={busy}>
                      <Clock size={15} className="faint" />
                      <span className="grow">
                        <div className="primary-text serif">{r.title}</div>
                        <div className="secondary-text">{r.dir}</div>
                      </span>
                      {r.kind && r.kind !== 'novel' && <Badge kind="accent">{r.kind === 'screenplay' ? 'Screenplay' : r.kind === 'memoir' ? 'Memoir' : 'Life story'}</Badge>}
                      <span className="end faint">{ago(r.opened)}</span>
                    </button>
                  ))}
                </div>
              )}
              <div className="row">
                <input className="input grow" value={openPath} onChange={(e) => setOpenPath(e.target.value)} placeholder="Your project folder" aria-label="Folder of the book to open" onKeyDown={(e) => e.key === 'Enter' && openPath && open(openPath)} />
                {window.quillgon?.chooseFolder ? (
                  <Button icon={<FolderOpen />} onClick={choose}>
                    Browse
                  </Button>
                ) : (
                  <Button icon={<ArrowRight />} disabled={!openPath} onClick={() => open(openPath)}>
                    Open
                  </Button>
                )}
              </div>
            </div>
            <div className="card">
              <h3>Explore the sample</h3>
              <p className="muted" style={{ lineHeight: 1.55, marginBottom: 12 }}>
                <span className="serif" style={{ color: 'var(--text)' }}>The Tidekeeper’s Ledger</span> is a short Cornish mystery, already written. A safe place to try things: change a detail and see what else in the story it affects.
              </p>
              <Button onClick={sample} disabled={busy} icon={<BookOpen />}>
                Open the sample novella
              </Button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
