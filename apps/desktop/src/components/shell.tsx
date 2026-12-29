import { useCallback, useEffect, useRef, useState } from 'react';
import { Command } from 'cmdk';
import {
  AlertTriangle,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronDown,
  CircleAlert,
  Cloud,
  CloudOff,
  FileText,
  GitBranch,
  GitMerge,
  Hammer,
  History,
  Library,
  Info,
  LayoutDashboard,
  ListTree,
  Moon,
  PanelLeft,
  Plus,
  Search,
  Settings,
  Sparkles,
  Sun,
  Users,
  Waves,
  X,
  Activity,
  Spline,
  Focus,
  ShieldCheck,
  Download,
  Feather,
  ChevronRight,
  Mic,
  CalendarDays,
  NotebookPen,
} from 'lucide-react';
import { useApp, type View } from '../lib/app';
import { get, post } from '../lib/api';
import { useResumable } from '../lib/jobs';
import { ago, cx, isMac, keys, loadPref, mod, plural, savePref } from '../lib/util';
import { Button, Drawer, Kbd, StopButton, SyncBadge, stageName } from './ui';
import { elapsedText, jobHome } from '../lib/job-labels';
import { usePrompt } from './confirm';
import { menuKeyDown, useEscape } from '../lib/layers';

/** What the author sees for a version of the book: the default one is the main version. */
const versionName = (b: string) => (b === 'main' ? 'Main version' : b);
/** A scene by its place in the book, never by its id. */
const sceneName = (scenes: { id: string }[], id: string | undefined | null, capital = false) => {
  const n = scenes.findIndex((s) => s.id === id);
  return n < 0 ? (capital ? 'This scene' : 'this scene') : `${capital ? 'Scene' : 'scene'} ${n + 1}`;
};

type NavEntry = { view: View; label: string; icon: typeof LayoutDashboard; shortcut: string };
const NAV: NavEntry[] = [
  { view: 'dashboard', label: 'Writing desk', icon: LayoutDashboard, shortcut: '1' },
  { view: 'build', label: 'Story planning', icon: Hammer, shortcut: '2' },
  { view: 'outline', label: 'Manuscript', icon: ListTree, shortcut: '3' },
  { view: 'ripple', label: 'Knock-on changes', icon: Waves, shortcut: '4' },
  { view: 'threads', label: 'Threads', icon: Spline, shortcut: '5' },
  { view: 'characters', label: 'Characters', icon: Users, shortcut: '6' },
  { view: 'reader', label: 'Reader report', icon: Activity, shortcut: '7' },
  { view: 'covers', label: 'Book covers', icon: BookOpen, shortcut: '8' },
];

const FILM_NAV: NavEntry[] = [
  { view: 'dashboard', label: 'Film desk', icon: LayoutDashboard, shortcut: '1' },
  { view: 'build', label: 'Scene plan', icon: ListTree, shortcut: '2' },
  { view: 'outline', label: 'Script pages', icon: FileText, shortcut: '3' },
  { view: 'characters', label: 'Cast & voices', icon: Users, shortcut: '4' },
  { view: 'reader', label: 'Table read', icon: Activity, shortcut: '5' },
];

/** A life story's sidebar: the same shell, with sessions, a timeline, people and a pre-publication check. */
const LIFE_NAV: NavEntry[] = [
  { view: 'dashboard', label: 'Writing desk', icon: LayoutDashboard, shortcut: '1' },
  { view: 'sessions', label: 'Sessions', icon: Mic, shortcut: '2' },
  { view: 'build', label: 'Shaping the book', icon: Hammer, shortcut: '3' },
  { view: 'outline', label: 'Manuscript', icon: ListTree, shortcut: '4' },
  { view: 'timeline', label: 'Timeline', icon: CalendarDays, shortcut: '5' },
  { view: 'characters', label: 'People', icon: Users, shortcut: '6' },
  { view: 'threads', label: 'Themes', icon: Spline, shortcut: '7' },
  { view: 'share', label: 'Before you share', icon: ShieldCheck, shortcut: '8' },
  { view: 'ripple', label: 'Knock-on changes', icon: Waves, shortcut: '' },
  { view: 'notebook', label: 'Ghostwriter’s notebook', icon: NotebookPen, shortcut: '' },
  { view: 'covers', label: 'Book covers', icon: BookOpen, shortcut: '' },
];

/** The sidebar for this kind of book, split into the workspace and review groups. */
export function navFor(kind: string | undefined): { all: NavEntry[]; workspace: NavEntry[]; review: NavEntry[]; reviewLabel: string } {
  if (kind === 'screenplay') return { all: FILM_NAV, workspace: FILM_NAV.slice(0, 3), review: FILM_NAV.slice(3), reviewLabel: 'Performance' };
  if (kind === 'life-story' || kind === 'memoir') return { all: LIFE_NAV, workspace: LIFE_NAV.slice(0, 4), review: LIFE_NAV.slice(4), reviewLabel: 'Life & review' };
  return { all: NAV, workspace: NAV.slice(0, 3), review: NAV.slice(3), reviewLabel: 'Story & review' };
}

export function Sidebar({ rail, onToggle }: { rail: boolean; onToggle: () => void }) {
  const { project, route, go, setPalette } = useApp();
  if (!project) return null;
  const counts: Partial<Record<View, { n: number; alert?: boolean }>> = {
    outline: { n: project.film?.pages ?? project.totals.scenes },
    build: project.film ? { n: project.totals.scenes } : undefined,
    ripple: project.ripple ? { n: (project.ripple.counts.pending ?? 0) + (project.ripple.counts.conflicts ?? 0), alert: true } : undefined,
    threads: { n: project.threads.length },
    characters: { n: project.characters.length },
    ...(project.life
      ? {
          sessions: project.life.sessions.some((x) => !x.ended) ? { n: 1, alert: true } : { n: project.life.questions.filter((q) => q.status === 'queued' && !q.ask).length },
          outline: { n: project.scenes.reduce((n, x) => n + x.notes, 0), alert: true },
        }
      : {}),
  };
  const nav = navFor(project.book.kind);
  return (
    <aside className="sidebar">
      <div className="brand">
        <span className="brand-mark">
          <Feather size={21} strokeWidth={1.5} />
        </span>
        <span className="brand-name">Quillgon<span className="brand-caption">A SPACE FOR YOUR STORY</span></span>
      </div>
      <button className="book-switch" onClick={() => project.film ? go('dashboard') : go('settings', 'book')} title={project.dir}>
        <span className="eyebrow">{project.film ? 'CURRENT SCREENPLAY' : 'CURRENT MANUSCRIPT'}</span><span className="book-title">{project.book.title}</span>
        <span className="faint" style={{ fontSize: 'var(--fs-caption)' }}>
          {project.film ? plural(project.film.pages, 'page') : plural(project.totals.words, 'word')} · {project.book.genre || (project.film ? 'screenplay' : project.life ? 'life story' : project.directForm === 'story' ? 'short story' : project.directForm || 'novel')}
        </span>
      </button>
      <button className="sidebar-search" onClick={() => setPalette(true)} title="Search and commands"><Search size={15} /><span>Find anything</span><Kbd>{keys('K')}</Kbd></button>
      <nav className="nav" aria-label="Main">
        <div className="nav-group">Workspace</div>
        {nav.workspace.map((n) => (
          <NavItem key={n.view} {...n} current={route.view === n.view || (n.view === 'outline' && route.view === 'scene')} count={counts[n.view]} onClick={() => go(n.view)} />
        ))}
        {!rail && project.structure.acts.length > 0 && <div className="manuscript-tree">
          <div className="nav-group">{project.film ? 'Sequences' : 'Chapters'}</div>
          {project.structure.acts.flatMap(a => a.chapters).map((c, index) => <details key={c.id} open={route.view === 'scene' && c.scenes.includes(route.id ?? '') || undefined}>
            <summary><ChevronRight size={12} /><span className="tree-number">{String(index + 1).padStart(2, '0')}</span><span>{c.title || `Chapter ${index + 1}`}</span></summary>
            {c.scenes.map(id => { const scene = project.scenes.find(s => s.id === id); return scene ? <button key={id} aria-current={route.view === 'scene' && route.id === id ? 'page' : undefined} onClick={() => go('scene', id)}><span className={`tree-dot ${scene.sync === 'unwritten' ? '' : 'written'}`} /><span>{scene.card.title || 'Untitled scene'}</span></button> : null; })}
          </details>)}
        </div>}
        <div className="nav-group">{nav.reviewLabel}</div>
        {nav.review.map((n) => (
          <NavItem key={n.view} {...n} current={route.view === n.view} count={counts[n.view]} onClick={() => go(n.view)} />
        ))}
      </nav>
      <div className="sidebar-foot">
        <NavItem view="books" label={project.film ? 'Your projects' : 'Your books'} icon={Library} current={false} onClick={() => go('books')} />
        <NavItem view="history" label="History" icon={History} current={route.view === 'history'} onClick={() => go('history')} />
        <NavItem view="settings" label="Settings" icon={Settings} current={route.view === 'settings'} onClick={() => go('settings')} />
        <button className="nav-item" onClick={onToggle} aria-label={rail ? 'Expand sidebar' : 'Collapse sidebar'} title={`${rail ? 'Expand' : 'Collapse'} sidebar (${mod}\\)`}>
          <PanelLeft />
          <span className="label">Collapse</span>
        </button>
      </div>
    </aside>
  );
}

function NavItem({ label, icon: Icon, current, count, onClick }: { view: View; label: string; icon: typeof LayoutDashboard; current: boolean; count?: { n: number; alert?: boolean }; onClick: () => void; shortcut?: string }) {
  return (
    <button className="nav-item" aria-current={current ? 'page' : undefined} onClick={onClick} title={label}>
      <Icon />
      <span className="label">{label}</span>
      {count && count.n > 0 && <span className={cx('count', count.alert && 'alert')}>{count.n}</span>}
    </button>
  );
}

const LIFE_TITLES: Partial<Record<View, string>> = { build: 'Shaping the book', characters: 'People', threads: 'Themes' };

const TITLES: Record<View, string> = {
  books: 'Your books',
  dashboard: 'Writing desk',
  build: 'Story planning',
  outline: 'Manuscript',
  scene: 'Scene',
  ripple: 'Knock-on changes',
  threads: 'Threads',
  characters: 'Characters',
  reader: 'Reader report',
  covers: 'Book covers',
  history: 'History',
  settings: 'Settings',
  sessions: 'Sessions',
  timeline: 'Timeline',
  notebook: 'Ghostwriter’s notebook',
  share: 'Before you share',
  revision: 'Revision',
};

/**
 * What Quillgon is doing right now, wherever you are in the app: one chip in the top bar that
 * names the work, counts through it, and takes you to the page where the result will appear.
 */
export function WorkChip() {
  const { jobs, go, route } = useApp();
  const [, tick] = useState(0);
  const running = jobs.length > 0;
  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => tick((x) => x + 1), 1000);
    return () => clearInterval(t);
  }, [running]);
  if (!running) return null;
  // The one actually working, not the ones waiting behind it.
  const job = jobs.find((j) => j.stage !== 'queued') ?? jobs[0];
  const waiting = jobs.length - 1;
  const home = jobHome(job);
  const here = home && route.view === home.view && (home.id === undefined || route.id === home.id);
  const counted = job.total && job.total > 1 ? `${Math.min((job.done ?? 0) + 1, job.total)} of ${job.total}` : '';
  const ms = job.started ? Date.now() - job.started : 0;
  return (
    <div className="activity" role="status" aria-live="off">
      <button
        type="button"
        className="activity-main"
        disabled={!home || !!here}
        title={[job.detail, home && !here ? 'Click to go to this work' : ''].filter(Boolean).join(' · ') || undefined}
        onClick={() => home && go(home.view as View, home.id)}
      >
        <span className="spinner" />
        <span className="activity-name">{stageName(job.stage, job.name)}</span>
        {counted && <span className="activity-count">{counted}</span>}
        {ms >= 5000 && <span className="faint">{elapsedText(ms)}</span>}
        {waiting > 0 && <span className="faint">+{waiting} waiting</span>}
      </button>
      {job.stoppable && <StopButton job={job} compact />}
    </div>
  );
}

export function TopBar() {
  const { project, route, go, setPalette, toast, refresh, fail } = useApp();
  const prompt = usePrompt();
  const [menu, setMenu] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!menu) return;
    const h = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setMenu(false);
    window.addEventListener('mousedown', h);
    return () => window.removeEventListener('mousedown', h);
  }, [menu]);
  // Opening the menu moves focus to its first item; Escape closes it and returns to the button.
  useEffect(() => {
    if (menu) menuRef.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
  }, [menu]);
  const closeMenu = useCallback((refocus = true) => {
    setMenu(false);
    if (refocus) trigger.current?.focus();
  }, []);
  useEscape(closeMenu, menu);
  if (!project) return null;
  const scene = route.view === 'scene' ? project.scenes.find((s) => s.id === route.id) : null;
  const branch = project.branches.current;

  const newWhatIf = async () => {
    closeMenu();
    const name = await prompt({
      title: 'New what-if',
      message: 'A what-if is a separate copy of your book for trying an idea. Changes made there stay there until you bring them into the main version.',
      label: 'Name',
      initial: 'what-if-',
      confirmLabel: 'Create what-if',
      validate: (v) => (project.branches.all.includes(v.replace(/\s+/g, '-')) ? 'A what-if with that name already exists.' : null),
    });
    if (!name) return;
    try {
      await post('/branches', { name: name.trim().replace(/\s+/g, '-') });
      toast({ kind: 'success', message: `Now exploring “${name}”`, detail: 'Changes here stay in this what-if until you bring them into the main version.' });
      refresh();
    } catch (e) {
      toast({ kind: 'error', message: 'Could not create the what-if', detail: (e as Error).message });
    }
  };
  const switchTo = async (b: string) => {
    closeMenu();
    try {
      const opened = await post<{ current: string; copied: boolean }>('/branches/switch', { name: b });
      if (opened.copied) toast({ kind: 'success', message: 'Opened a copy as “' + opened.current + '”', detail: 'The saved version remains under “' + b + '”.' });
      else toast({ kind: 'info', message: `Switched to ${b === 'main' ? 'the main version' : `“${b}”`}` });
    } catch (e) {
      fail(`Could not switch to ${b === 'main' ? 'the main version' : `“${b}”`}`)(e);
    }
    refresh();
  };
  const merge = async () => {
    closeMenu();
    try {
      await post('/branches/switch', { name: 'main' });
      const r = await post<{ ok: boolean; conflicts: string[] }>('/branches/merge', { from: branch });
      toast(r.ok ? { kind: 'success', message: `Brought “${branch}” into the main version` } : { kind: 'error', message: 'Both versions changed the same parts, so they could not be combined', detail: r.conflicts.join(', ') });
    } catch (e) {
      fail(`Could not bring “${branch}” into the main version`)(e);
    }
    refresh();
  };

  return (
    <header className="topbar">
      <div className="crumbs">
        <button className="crumb-book" onClick={() => go('dashboard')}>{project.book.title}</button><span className="sep">/</span><span className="muted">{(project.film && FILM_NAV.find((v) => v.view === route.view)?.label) || (project.life && LIFE_TITLES[route.view]) || TITLES[route.view]}</span>
        {scene && (
          <>
            <span className="sep">/</span>
            <span>
              <span className="faint">{sceneName(project.scenes, scene.id, true)}</span> {scene.card.title}
            </span>
          </>
        )}
      </div>
      <div className="spacer" /><WorkChip /><ThemeToggle />
      {project.mode === 'offline' && (
        <span className="badge warning" title="Practice mode: no AI is used, and anything written is placeholder text. You can change this in Settings.">
          <CloudOff /> Practice mode
        </span>
      )}
      <div ref={ref} style={{ position: 'relative' }}>
        <Button
          ref={trigger}
          size="sm"
          variant="ghost"
          icon={<GitBranch />}
          onClick={() => setMenu((m) => !m)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') (e.preventDefault(), setMenu(true));
          }}
          aria-haspopup="menu"
          aria-expanded={menu}
          aria-controls={menu ? 'branch-menu' : undefined}
        >
          {versionName(branch)} <ChevronDown size={12} />
        </Button>
        {menu && (
          <div
            ref={menuRef}
            id="branch-menu"
            className="menu"
            role="menu"
            aria-label="What-ifs"
            style={{ right: 0, top: 34 }}
            onKeyDown={(e) => {
              if (e.key === 'Tab') closeMenu(false);
              else menuKeyDown(e);
            }}
          >
            <div className="menu-label" aria-hidden>What-ifs</div>
            {project.branches.all.map((b) => (
              <button key={b} role="menuitem" tabIndex={-1} aria-current={b === branch || undefined} onClick={() => switchTo(b)}>
                {b === branch ? <Check /> : <GitBranch />} {versionName(b)}
              </button>
            ))}
            <hr />
            <button role="menuitem" tabIndex={-1} onClick={newWhatIf}>
              <Plus /> New what-if from here
            </button>
            {branch !== 'main' && (
              <>
                <button role="menuitem" tabIndex={-1} onClick={() => (closeMenu(false), go('history', `compare:${branch}`))}>
                  <Spline /> Compare with the main version
                </button>
                <button role="menuitem" tabIndex={-1} onClick={merge}>
                  <GitMerge /> Bring into the main version
                </button>
              </>
            )}
          </div>
        )}
      </div>
      <Button size="sm" variant="ghost" icon={<Search />} onClick={() => setPalette(true)} tip="Search and commands" kbd={keys('K')}>
        <span className="muted">Search</span>
      </Button>
    </header>
  );
}

export function ThemeToggle() {
  const [theme, setTheme] = useState(() => document.documentElement.dataset.theme ?? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'));
  useEffect(() => {
    const observer = new MutationObserver(() => setTheme(document.documentElement.dataset.theme ?? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')));
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    return () => observer.disconnect();
  }, []);
  return <Button size="sm" variant="ghost" iconOnly icon={theme === 'dark' ? <Sun /> : <Moon />} tip={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`} onClick={() => {
    const next = theme === 'dark' ? 'light' : 'dark';
    savePref('theme', next); document.documentElement.dataset.theme = next; setTheme(next);
  }} />;
}

/** "45s", "3m 05s". */
function elapsed(ms: number): string {
  const s = Math.floor(ms / 1000);
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, '0')}s`;
}

const AGENT_LABEL: Record<string, string> = {
  'planner.cards': 'Scene plans',
  'planner.structures': 'Structure',
  'planner.plot-points': 'Plot points',
  'writer.write': 'Writing',
  'extractor.extract': 'Noting what changed in the story',
  'reviser.revise-lines': 'Small fixes',
  'reviser.revise-prose': 'Rewriting',
  'reviser.revise-card': 'Revising a scene plan',
  'humaniser.line-edit': 'Tidying the wording',
  'judge.pairwise': 'Comparing two versions',
  'voice.voice': 'Checking how characters speak',
  'muse.talk': 'Thinking partner',
  'muse.expand': 'Thinking partner',
};
const agentLabel = (a?: string) => (a ? (AGENT_LABEL[a] ?? '') : '');

/** What the system did on its own and where it struggled, from its own logs. */
function HealthSection() {
  const { project: p } = useApp();
  if (!p) return null;
  const h = p.health;
  const rows = [
    ...h.failed.map((e) => ({ e, tone: 'var(--danger)', label: 'Failed' })),
    ...h.lowered.map((e) => ({ e, tone: 'var(--warning)', label: 'Ran with less effort' })),
    ...h.slow.map((e) => ({ e, tone: 'var(--warning)', label: 'Slow' })),
    ...h.fixes.map((e) => ({ e, tone: 'var(--accent)', label: 'Fixed its draft' })),
    ...h.repairs.map((e) => ({ e, tone: 'var(--success)', label: 'Repaired' })),
  ]
    .sort((a, b) => b.e.ts.localeCompare(a.e.ts))
    // Older logs have one line per scene for the same repair: show it once.
    .filter((r, n, all) => n === 0 || !(all[n - 1].label === r.label && all[n - 1].e.message.replace(/\bs\d+\b/g, '') === r.e.message.replace(/\bs\d+\b/g, '')));
  return (
    <section>
      <h3 className="issues-head">How the AI has been doing (last 7 days)</h3>
      <p className="secondary-text" style={{ marginBottom: 8 }}>
        {plural(h.calls, 'request')} to the AI: {h.counts.failed} failed, {h.counts.lowered} ran with less effort, {h.counts.slow} were slow. On its own it fixed {plural(h.counts.fixes, 'draft')} and made {plural(h.counts.repairs, 'repair')}.
      </p>
      {rows.length ? (
        <div className="list">
          {rows.slice(0, 12).map(({ e, tone, label }, n) => (
            <div key={n} className="list-item issue-row" style={{ cursor: 'default' }}>
              <span className="dot" style={{ color: tone, marginTop: 6 }} />
              <span className="grow">
                <div className="primary-text">{e.message}</div>
                <div className="secondary-text">
                  {label}
                  {e.agent && agentLabel(e.agent) ? ` · ${agentLabel(e.agent)}` : ''}
                  {e.scene ? ` · ${sceneName(p.scenes, e.scene, true)}` : ''} · {ago(e.ts)}
                </div>
              </span>
            </div>
          ))}
        </div>
      ) : (
        <p className="muted">Nothing went wrong, and nothing needed repairing.</p>
      )}
    </section>
  );
}

/** Every open continuity issue and out-of-sync scene, each linking to its scene. */
function IssuesDrawer({ onClose }: { onClose: () => void }) {
  const { project: p, go, job: run, toast, refresh, fail } = useApp();
  const [checking, setChecking] = useState(false);
  const [localActing, setActing] = useState<string | null>(null);
  // A rewrite carries on if the drawer is closed; reopening it shows which issue is being worked on.
  const rewriting = useResumable('/issues/rewrite', undefined, () => refresh());
  const acting = localActing ?? (rewriting ? `${rewriting.about?.scene}|${rewriting.about?.message}` : null);
  if (!p) return null;
  const title = (id: string) => p.scenes.find((s) => s.id === id)?.card.title ?? '';
  const statement = new Map(p.facts.map((f) => [f.id, f.statement]));
  // Ids in quotes ("eleven-thousand-years-elapsed") read better as what they stand for.
  const about = (message: string) => [...message.matchAll(/"([^"]+)"/g)].map((m) => statement.get(m[1])).filter(Boolean) as string[];
  const issues = [...p.continuity.mechanical, ...p.continuity.model];
  const unsynced = p.scenes.filter((s) => s.sync === 'conflict' || s.sync === 'card_ahead' || s.sync === 'prose_ahead');
  const open = (id: string) => (onClose(), go('scene', id));
  type Issue = (typeof issues)[number];
  const act = async (i: Issue, what: 'keep-prose' | 'rewrite' | 'dismiss') => {
    const body = { scene: i.scene, message: i.message };
    setActing(`${i.scene}|${i.message}`);
    try {
      if (what === 'rewrite') {
        const r = await run<{ fixed: boolean }>('/issues/rewrite', body, `Rewriting ${sceneName(p.scenes, i.scene)}`);
        toast(r.fixed ? { kind: 'success', message: `Rewrote ${sceneName(p.scenes, i.scene)}`, detail: 'The issue is fixed.' } : { kind: 'warning', message: `Rewrote ${sceneName(p.scenes, i.scene)}`, detail: 'The issue is still there. Open the scene to look at it.' });
      } else {
        await post(`/issues/${what}`, body);
        toast({ kind: 'success', message: what === 'dismiss' ? 'Marked as not a problem' : `The plan now matches ${sceneName(p.scenes, i.scene)}` });
      }
      await refresh();
    } catch (e) {
      fail(what === 'rewrite' ? 'Could not rewrite the scene' : 'Could not change the plan')(e);
    } finally {
      setActing(null);
    }
  };
  /** What each choice does, in the issue's own terms. */
  const choices = (i: Issue) => {
    if (i.kind === 'unknown-fact' && i.character && i.fact) {
      const who = p.characters.find((c) => c.id === i.character)?.bio.name.split(' ')[0] ?? i.character;
      return {
        prose: `Keep the text: ${who} learns it in ${sceneName(p.scenes, i.scene)}${i.planned ? `, not ${sceneName(p.scenes, i.planned)}` : ''}.`,
        plan: `Keep the plan: rewrite ${sceneName(p.scenes, i.scene)} so ${who} does not know it yet.`,
      };
    }
    return { prose: null, plan: `Rewrite ${sceneName(p.scenes, i.scene)} to fix this.` };
  };
  const check = async () => {
    setChecking(true);
    try {
      await run('/quality/continuity', {}, 'Continuity');
      toast({ kind: 'success', message: 'Continuity checked' });
    } finally {
      setChecking(false);
    }
  };
  return (
    <Drawer
      title="Issues"
      onClose={onClose}
      footer={
        <Button icon={<ShieldCheck />} onClick={check} disabled={checking}>
          {checking ? 'Checking…' : 'Check continuity again'}
        </Button>
      }
    >
      <div className="stack lg">
        <section>
          <h3 className="issues-head">Continuity</h3>
          {issues.length ? (
            <div className="list">
              {issues.map((i, n) => {
                const c = choices(i);
                const busy = acting === `${i.scene}|${i.message}`;
                return (
                  <div key={n} className="issue">
                    <button className="list-item issue-row" onClick={() => i.scene && open(i.scene)}>
                      <CircleAlert size={14} style={{ color: i.severity === 'high' ? 'var(--danger)' : 'var(--warning)', flex: 'none' }} />
                      <span className="grow">
                        <div className="primary-text">{i.message}</div>
                        {about(i.message).map((a, k) => <div key={k} className="secondary-text">{a}</div>)}
                        <div className="secondary-text">{sceneName(p.scenes, i.scene, true)} · {title(i.scene)}</div>
                      </span>
                      <ChevronRight size={14} className="faint" />
                    </button>
                    <div className="issue-actions">
                      {c.prose && (
                        <Button size="sm" disabled={!!acting} onClick={() => act(i, 'keep-prose')} title={c.prose}>
                          Keep the text
                        </Button>
                      )}
                      <Button size="sm" disabled={!!acting} onClick={() => act(i, 'rewrite')} title={c.plan}>
                        {busy ? 'Working…' : c.prose ? 'Keep the plan' : 'Rewrite the scene'}
                      </Button>
                      <Button size="sm" variant="ghost" disabled={!!acting} onClick={() => act(i, 'dismiss')} title="Hide this issue; it is not a problem">
                        Not a problem
                      </Button>
                    </div>
                    <p className="issue-help">{[c.prose, c.plan].filter(Boolean).join(' ')}</p>
                  </div>
                );
              })}
            </div>
          ) : (
            <p className="muted">No continuity issues.</p>
          )}
        </section>
        <HealthSection />
        <section>
          <h3 className="issues-head">Scenes that no longer match their plan</h3>
          {unsynced.length ? (
            <div className="list">
              {unsynced.map((s) => (
                <button key={s.id} className="list-item issue-row" onClick={() => open(s.id)}>
                  <SyncBadge state={s.sync} compact />
                  <span className="grow">
                    <div className="primary-text">{sceneName(p.scenes, s.id, true)} · {s.card.title}</div>
                    <div className="secondary-text">{s.sync === 'prose_ahead' ? 'You edited the text. Open the scene and use “Check what changed” so the rest of the book knows' : s.sync === 'card_ahead' ? 'Plan changed since this was written' : 'Plan and text both changed'}</div>
                  </span>
                  <ChevronRight size={14} className="faint" />
                </button>
              ))}
            </div>
          ) : (
            <p className="muted">{p.directForm ? 'Direct drafts have no scene plan to compare against.' : 'Every written scene matches its plan.'}</p>
          )}
        </section>
      </div>
    </Drawer>
  );
}

export function StatusBar() {
  const { project, jobs, go, savedAt, saveProblem } = useApp();
  const [showIssues, setShowIssues] = useState(false);
  const [, tick] = useState(0);
  const running = jobs.length > 0;
  useEffect(() => {
    // Every second while a job runs, so its elapsed time counts up.
    const t = setInterval(() => tick((x) => x + 1), running ? 1000 : 5000);
    return () => clearInterval(t);
  }, [running]);
  if (!project) return null;
  const writing = project.book.kind === 'novel' && project.book.adaptive?.enabled ? project.book.adaptive : undefined;
  const flexible = project.directForm || (writing && !writing.length);
  const sync = project.totals.bySync;
  const out = (sync.card_ahead ?? 0) + (sync.prose_ahead ?? 0) + (sync.conflict ?? 0);
  const issues = project.continuity.mechanical.length + project.continuity.model.length;
  const recentFailures = project.health.failed.filter((e) => Date.now() - Date.parse(e.ts) < 86_400_000).length;
  const job = jobs[jobs.length - 1];
  return (
    <footer className="statusbar">
      {job ? (
        <span className="item job">
          <span className="dot pulse" style={{ color: 'var(--accent)' }} />
          {stageName(job.stage, job.name)}
          {job.detail && <span className="faint">· {job.detail}</span>}
          {job.started && Date.now() - job.started >= 5000 && <span className="faint">· {elapsed(Date.now() - job.started)}</span>}
        </span>
      ) : saveProblem ? (
        <span className="item" role="status" title={saveProblem}>
          <CloudOff style={{ color: 'var(--danger)' }} /> Last save failed
        </span>
      ) : (
        <span className="item">
          <Cloud /> {savedAt ? `Saved ${ago(savedAt)}` : 'All changes saved'}
        </span>
      )}
      <span className="grow" />
      {project.film ? (
        <>
          <button type="button" className="item" onClick={() => go('build')}>{project.film.written} of {project.totals.scenes} scenes drafted</button>
          <button type="button" className="item" onClick={() => go('outline')}>{project.film.pages} / {project.film.target} pages</button>
        </>
      ) : <>
      {project.directForm && !out ? <button type="button" className="item" onClick={() => go('settings', 'adaptive')}>Direct draft</button> :
      <button type="button" className="item" title="Scenes whose plan and text no longer match" onClick={() => setShowIssues(true)}>
        {out ? <AlertTriangle style={{ color: 'var(--warning)' }} /> : <ShieldCheck style={{ color: 'var(--success)' }} />}
        {out ? (out === 1 ? '1 scene doesn’t match its plan' : `${out} scenes don’t match their plans`) : 'Every scene matches its plan'}
      </button>}
      <button type="button" className="item" title="Open continuity issues" onClick={() => setShowIssues(true)}>
        <CircleAlert style={{ color: issues ? 'var(--danger)' : undefined }} />
        {plural(issues, 'issue')}
      </button>
      {recentFailures > 0 && (
        <button type="button" className="item" title="Times in the last day that the AI did not finish what it was asked" onClick={() => setShowIssues(true)} style={{ color: 'var(--danger)' }}>
          <CircleAlert /> {plural(recentFailures, 'AI error')}
        </button>
      )}
      {showIssues && <IssuesDrawer onClose={() => setShowIssues(false)} />}
      <span className="item">{project.totals.words.toLocaleString('en')}{!flexible && ' / ' + project.book.target_words.toLocaleString('en')} words</span>
      </>}
      <span className="item">${project.costs.total_usd.toFixed(2)} spent</span>
    </footer>
  );
}

export function Toasts() {
  const { toasts, dismiss } = useApp();
  const icon = { success: <CheckCircle2 />, error: <CircleAlert />, warning: <AlertTriangle />, info: <Info /> };
  return (
    <div className="toasts" role="region" aria-live="polite" aria-label="Notifications">
      {toasts.map((t) => (
        <div key={t.id} className={cx('toast', t.kind)}>
          {icon[t.kind]}
          <div className="msg" title={t.technical}>
            {t.message}
            {t.detail && <small>{t.detail}</small>}
          </div>
          {t.action && (
            <Button size="sm" onClick={() => (t.action!.run(), dismiss(t.id))}>
              {t.action.label}
            </Button>
          )}
          <Button size="sm" variant="ghost" iconOnly icon={<X />} tip="Dismiss" onClick={() => dismiss(t.id)} />
        </div>
      ))}
    </div>
  );
}

export function CommandPalette() {
  const { project, palette, setPalette, go, job, toast, setFocus, focus, fail } = useApp();
  const open = palette && !!project;
  useEscape(() => setPalette(false), open);
  // Return focus to wherever it was when the palette closes.
  const returnTo = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (!open) return;
    returnTo.current = document.activeElement as HTMLElement | null;
    return () => {
      const el = returnTo.current;
      if (el?.isConnected && (document.activeElement === document.body || !document.activeElement)) el.focus();
    };
  }, [open]);
  if (!open) return null;
  // job() has already shown its error; this only stops the rejection going unhandled.
  const quiet = () => undefined;
  const run = (fn: () => void) => () => {
    setPalette(false);
    fn();
  };
  const theme = (t: string) => {
    savePref('theme', t);
    try {
      localStorage.setItem('ne.theme', t);
    } catch {
      // ignore
    }
    if (t === 'system') delete document.documentElement.dataset.theme;
    else document.documentElement.dataset.theme = t;
  };
  return (
    <>
      <div className="scrim" onClick={() => setPalette(false)} />
      <Command className="cmdk" label="Command palette" loop>
        <Command.Input autoFocus placeholder={project.film ? "Search scenes, cast, or type a command…" : "Search scenes, characters, threads, or type a command…"} />
        <Command.List>
          <Command.Empty>Nothing matches.</Command.Empty>
          <Command.Group heading="Go to">
            {navFor(project?.book.kind).all.map((n) => (
              <Command.Item key={n.view} value={`go ${n.label}`} onSelect={run(() => go(n.view))}>
                <n.icon /> {n.label}
                {n.shortcut && (
                  <span className="end">
                    <Kbd>{mod}</Kbd>
                    <Kbd>{n.shortcut}</Kbd>
                  </span>
                )}
              </Command.Item>
            ))}
            <Command.Item value="go history" onSelect={run(() => go('history'))}>
              <History /> History
            </Command.Item>
            <Command.Item value="go settings" onSelect={run(() => go('settings'))}>
              <Settings /> Settings
            </Command.Item>
          </Command.Group>
          <Command.Group heading="Actions">
            {project.film ? (
              <Command.Item value="screenplay table read dialogue" onSelect={run(() => go('reader'))}>
                <Activity /> Review the screenplay
              </Command.Item>
            ) : <>
            <Command.Item value="run reader test read simulated first reader" onSelect={run(() => job('/quality/reader', {}, 'Test read').then(() => (toast({ kind: 'success', message: 'Test read finished' }), go('reader')), quiet))}>
              <Activity /> Run the test reader
            </Command.Item>
            <Command.Item value="check continuity" onSelect={run(() => job('/quality/continuity', {}, 'Continuity check').then(() => toast({ kind: 'success', message: 'Continuity checked' }), quiet))}>
              <ShieldCheck /> Check continuity
            </Command.Item>
            <Command.Item value="voice repetition report" onSelect={run(() => post('/quality/voice').then((r: any) => toast({ kind: 'info', message: r.warnings ? `${plural(r.warnings, 'thing', 'things')} to look at in how characters speak` : 'Nothing to fix in how characters speak' }), fail('Could not run that check')))}>
              <Sparkles /> Check how characters speak, and repeated wording
            </Command.Item>
            </>}
            <Command.Item value="focus mode distraction free" onSelect={run(() => setFocus(!focus))}>
              <Focus /> {focus ? 'Leave' : 'Enter'} focus mode
              <span className="end">
                <Kbd>{mod}</Kbd>
                <Kbd>.</Kbd>
              </span>
            </Command.Item>
            {project.film ? (
              <Command.Item value="export PDF Final Draft Fountain" onSelect={run(() => go('outline'))}>
                <Download /> Preview and export the script
              </Command.Item>
            ) : <Command.Item value="export manuscript markdown" onSelect={run(() => get('/export?format=md').then((r: any) => toast({ kind: 'success', message: 'Exported', detail: r.file }), fail('Export failed')))}>
              <Download /> Export the manuscript as a text file
            </Command.Item>}
            <Command.Item value="theme light" onSelect={run(() => theme('light'))}>
              <Sun /> Light theme
            </Command.Item>
            <Command.Item value="theme dark" onSelect={run(() => theme('dark'))}>
              <Moon /> Dark theme
            </Command.Item>
            <Command.Item value="theme system" onSelect={run(() => theme('system'))}>
              <Sun /> Follow system theme
            </Command.Item>
          </Command.Group>
          <Command.Group heading="Scenes">
            {project.scenes.map((s) => (
              <Command.Item key={s.id} value={`scene ${s.id} ${s.card.title} ${s.card.purpose}`} onSelect={run(() => go('scene', s.id))}>
                <FileText /> <span className="faint">{sceneName(project.scenes, s.id, true)}</span> {s.card.title}
              </Command.Item>
            ))}
          </Command.Group>
          <Command.Group heading="Characters">
            {project.characters.map((c) => (
              <Command.Item key={c.id} value={`character ${c.bio.name} ${c.bio.role}`} onSelect={run(() => go('characters', c.id))}>
                <Users /> {c.bio.name} <span className="faint">{c.bio.role}</span>
              </Command.Item>
            ))}
          </Command.Group>
          <Command.Group heading="Threads">
            {project.threads.map((t) => (
              <Command.Item key={t.id} value={`thread ${t.title} ${t.id}`} onSelect={run(() => go('threads', t.id))}>
                <Spline /> {t.title || t.id}
              </Command.Item>
            ))}
          </Command.Group>
        </Command.List>
      </Command>
    </>
  );
}

/** Global keyboard shortcuts. */
export function useShortcuts(toggleRail: () => void) {
  const app = useApp();
  // Read the latest state through a ref so the listener is attached once, not on every render.
  const latest = useRef({ app, toggleRail });
  latest.current = { app, toggleRail };
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      const m = isMac ? e.metaKey : e.ctrlKey;
      if (!m) return;
      const { app: a, toggleRail: rail } = latest.current;
      if (e.key.toLowerCase() === 'k') {
        e.preventDefault();
        a.setPalette(!a.palette);
      } else if (e.key === '\\') {
        e.preventDefault();
        rail();
      } else if (e.key === '.') {
        e.preventDefault();
        a.setFocus(!a.focus);
      } else if (/^[1-8]$/.test(e.key)) {
        e.preventDefault();
        const entry = navFor(a.project?.book.kind).all[Number(e.key) - 1];
        if (entry) a.go(entry.view);
      } else if (e.key === ',') {
        e.preventDefault();
        a.go('settings');
      }
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, []);
}

export function useRail(): [boolean, () => void] {
  const [rail, setRail] = useState(() => loadPref('rail', false));
  const toggle = useCallback(() => setRail((r) => (savePref('rail', !r), !r)), []);
  return [rail, toggle];
}
