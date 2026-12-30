import { useEffect, useState } from 'react';
import { BookOpen, Check, PenLine, Cpu, Download, Mic, Palette, RotateCcw, ScrollText, Type, Waves, FolderOpen } from 'lucide-react';
import { get, put } from '../lib/api';
import { useApp } from '../lib/app';
import type { Book } from '../lib/types';
import { loadPref, money, savePref } from '../lib/util';
import { Badge, Button, Field, Segmented } from '../components/ui';
import { AdaptiveSettingsView } from './adaptive';
import { WritingSettings } from './writing-settings';
import { StyleSettings } from './style-settings';
import { ApiKeyCard } from '../components/api-key';
import { VoiceSettings } from './voice-settings';
import { BASE_MODELS, CODEX_MODELS, DEFAULT_AGENT_EFFORT, DEFAULT_AGENT_TIERS, HYBRID_E, modelForTier } from '@quillgon/core/schemas';

const TABS = [
  { id: 'book', label: 'Book', icon: BookOpen },
  { id: 'models', label: 'AI and cost', icon: Cpu },
  { id: 'adaptive', label: 'Adaptive writing', icon: PenLine },
  { id: 'writing', label: 'Writing', icon: ScrollText },
  { id: 'style', label: 'Style', icon: Type },
  { id: 'voice', label: 'Dictation', icon: Mic },
  { id: 'prompts', label: 'AI instructions (advanced)', icon: ScrollText },
  { id: 'appearance', label: 'Appearance', icon: Palette },
] as const;

export function SettingsView({ tab }: { tab?: string }) {
  const { project: p, go } = useApp();
  const tabs = TABS.filter((t) => p?.film
    ? ['models', 'adaptive', 'prompts', 'appearance'].includes(t.id)
    : t.id !== 'writing' || p?.book.kind === 'novel');
  const current = tabs.some((t) => t.id === tab) ? tab! : tabs[0].id;
  if (!p) return null;
  return (
    <div className="page">
      <div className="page-inner">
        <div className="page-head">
          <div>
            <h1>Settings</h1>
            <p className="sub">{p.film ? 'Manage model choices, costs and screenplay instructions.' : 'Make this space your own. Manage your book, writing style, and preferences.'}</p>
          </div>
        </div>
        <div className="settings-layout">
          <nav className="settings-nav list" aria-label="Settings">
            {tabs.map((t) => (
              <button key={t.id} className="nav-item" aria-current={current === t.id ? 'page' : undefined} onClick={() => go('settings', t.id)}>
                <t.icon /> <span className="label">{t.label}</span>
              </button>
            ))}
          </nav>
          <div>
            {current === 'book' && <BookSettings />}
            {current === 'models' && <ModelSettings />}
            {current === 'adaptive' && <AdaptiveSettingsView key={p.dir + p.branches.current} />}
            {current === 'writing' && <WritingSettings key={p.dir} />}
            {current === 'style' && <StyleSettings />}
            {current === 'voice' && <VoiceSettings />}
            {current === 'prompts' && <PromptSettings />}
            {current === 'appearance' && <Appearance />}
          </div>
        </div>
      </div>
    </div>
  );
}

function useSaver() {
  const { toast, refresh, markSaved } = useApp();
  return async (fn: () => Promise<unknown>, msg = 'Saved') => {
    try {
      await fn();
      markSaved();
      toast({ kind: 'success', message: msg });
      refresh();
    } catch (e) {
      toast({ kind: 'error', message: 'Not saved', detail: (e as Error).message });
    }
  };
}

function BookSettings() {
  const { project: p } = useApp();
  const save = useSaver();
  const [b, setB] = useState<Book>(p!.book);
  useEffect(() => setB(p!.book), [p!.book]);
  return (
    <div className="stack lg">
      <div className="card stack lg">
        <Field label="Title">
          <input className="input" value={b.title} onChange={(e) => setB({ ...b, title: e.target.value })} />
        </Field>
        <div className="grid-2">
          <Field label="Genre">
            <input className="input" value={b.genre} onChange={(e) => setB({ ...b, genre: e.target.value })} />
          </Field>
          {!(b.adaptive?.enabled && b.adaptive.form) && <Field label={b.kind === 'novel' && b.adaptive?.enabled && !b.adaptive.length ? 'Planning estimate (words)' : 'Target length (words)'}>
            <input className="input num" type="number" step={1000} value={b.target_words} onChange={(e) => setB({ ...b, target_words: Number(e.target.value) })} />
          </Field>}
          <Field label="Point of view">
            <select className="select" value={b.pov_mode} onChange={(e) => setB({ ...b, pov_mode: e.target.value as Book['pov_mode'] })}>
              <option value="first">First person</option>
              <option value="third-limited">Third person limited</option>
              <option value="third-omniscient">Third person omniscient</option>
              <option value="multiple">Multiple</option>
            </select>
          </Field>
          <Field label="Tense">
            <select className="select" value={b.tense} onChange={(e) => setB({ ...b, tense: e.target.value as Book['tense'] })}>
              <option value="past">Past</option>
              <option value="present">Present</option>
            </select>
          </Field>
        </div>
        <div>
          <Button variant="primary" icon={<Check />} onClick={() => save(() => put('/book', { book: b }))}>
            Save
          </Button>
        </div>
      </div>
      {p!.life && <LifeSettingsCard />}
      <div className="card stack">
        <div className="card-head">
          <Waves size={16} />
          <h3>Ripples</h3>
        </div>
        <div className="grid-3">
          <Field label="Hop limit" hint="1 = direct references only; 2 adds threads and character state.">
            <select className="select" value={b.ripple.hop_limit} onChange={(e) => setB({ ...b, ripple: { ...b.ripple, hop_limit: Number(e.target.value) } })}>
              {[1, 2, 3].map((n) => (
                <option key={n}>{n}</option>
              ))}
            </select>
          </Field>
          <Field label="Cascade cap" hint="Rounds before a ripple stops and reports.">
            <input className="input num" type="number" min={1} max={10} value={b.ripple.round_cap} onChange={(e) => setB({ ...b, ripple: { ...b.ripple, round_cap: Number(e.target.value) } })} />
          </Field>
          <Field label="Similarity threshold" hint="For listing related scenes (hop 3).">
            <input className="input num" type="number" step={0.02} min={0} max={1} value={b.ripple.similarity_threshold} onChange={(e) => setB({ ...b, ripple: { ...b.ripple, similarity_threshold: Number(e.target.value) } })} />
          </Field>
        </div>
        <div>
          <Button icon={<Check />} onClick={() => save(() => put('/book', { book: b }))}>
            Save
          </Button>
        </div>
      </div>
      <div className="card stack">
        <div className="card-head">
          <FolderOpen size={16} />
          <h3>Files</h3>
        </div>
        <p className="mono muted">{p!.dir}</p>
        <div className="btn-row">
          <Button icon={<Download />} onClick={() => save(() => get('/export?format=md'), 'Exported to export/')}>
            Export Markdown
          </Button>
          <Button icon={<Download />} onClick={() => save(() => get('/export?format=docx'), 'Exported .docx')}>
            Export .docx
          </Button>
          <Button icon={<Download />} onClick={() => save(() => get('/export?format=epub'), 'Exported .epub')}>
            Export .epub
          </Button>
        </div>
        <span className="faint">.docx and .epub need Pandoc installed.</span>
      </div>
    </div>
  );
}

const TIERS = ['frontier', 'mid', 'small', 'reader'] as const;
const AGENTS = ['interviewer', 'planner', 'writer', 'editor', 'reviser', 'extractor', 'humaniser', 'judge', 'critic', 'reader', 'continuity'] as const;
const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'] as const;

function ModelSettings() {
  const { project: p } = useApp();
  const save = useSaver();
  const [b, setB] = useState<Book>(p!.book);
  useEffect(() => setB(p!.book), [p!.book]);
  const defaults = b.kind === 'novel' ? HYBRID_E.models : BASE_MODELS;
  const tier = (t: (typeof TIERS)[number]) => modelForTier(b.models, t);
  const setTier = (t: (typeof TIERS)[number], patch: object) => setB({ ...b, models: { ...b.models, [t]: { ...tier(t), ...patch } } });
  const offline = tier('frontier').provider === 'offline';
  const openAI = TIERS.every((t) => tier(t).provider === 'openai');
  const hybrid = b.kind === 'novel' && openAI && !b.models.writer
    && b.agents.extractor === HYBRID_E.agents.extractor && Object.keys(b.agents).length === 1
    && !Object.keys(b.efforts).length
    && TIERS.every((t) => tier(t).model === defaults[t].model && tier(t).effort === defaults[t].effort);
  const usesAnthropic = TIERS.some((t) => tier(t).provider === 'anthropic');
  // One dial for thinking time; "custom" when the models have been set one by one.
  const base = (t: (typeof TIERS)[number]) => (tier(t).provider === 'codex' ? CODEX_MODELS : defaults)[t].effort ?? 'medium';
  const thinking = TIERS.every((t) => (tier(t).effort ?? 'medium') === base(t)) ? 'standard' : TIERS.every((t) => tier(t).effort === 'low') ? 'low' : TIERS.every((t) => tier(t).effort === 'high') ? 'high' : 'custom';
  return (
    <div className="stack lg">
      <ApiKeyCard provider="openai" />
      {usesAnthropic && <ApiKeyCard provider="anthropic" />}
      <div className="card stack">
        <div className="row">
          <h3 className="grow">Where the AI comes from</h3>
          <Segmented
            value={offline ? 'offline' : TIERS.every((t) => tier(t).provider === 'codex') ? 'codex' : openAI ? 'live' : 'custom'}
            options={[
              { value: 'live', label: 'OpenAI, your own key' },
              { value: 'codex', label: 'ChatGPT plan (Codex)' },
              { value: 'offline', label: 'Practice mode' },
            ]}
            onChange={(v) => {
              if (v === 'live' && b.kind === 'novel') {
                if (!openAI) setB({ ...b, ...HYBRID_E });
                return;
              }
              const models = Object.fromEntries(TIERS.map((t) => [t, v === 'offline' ? { provider: 'offline', model: 'offline', price_in: 0, price_out: 0 } : v === 'codex' ? CODEX_MODELS[t] : defaults[t]]));
              setB({ ...b, models, agents: hybrid ? {} : b.agents });
            }}
          />
        </div>
        <p className="muted">
          {offline
            ? 'Practice mode uses no AI and costs nothing: Quillgon fills in placeholder text so you can look around.'
            : TIERS.every((t) => tier(t).provider === 'codex')
              ? 'Uses your ChatGPT plan. Sign in first by running “codex login” on this computer. Your plan’s limits apply, and nothing is charged per use.'
              : 'The usual choice. Quillgon uses the OpenAI key above, and you pay OpenAI for what you use.'}
        </p>
        {openAI && b.kind === 'novel' && (
          <div className="row wrap">
            <p className="muted grow">
              Hybrid E uses Sol to plan, write, revise, proofread and review. Terra edits the lines and Luna records story facts.
              {!hybrid && ' Applying it resets the models, job assignments and effort settings for this book when you save.'}
            </p>
            {hybrid
              ? <Badge kind="accent">Hybrid E</Badge>
              : <Button icon={<RotateCcw />} onClick={() => setB({ ...b, ...HYBRID_E })}>Use Hybrid E</Button>}
          </div>
        )}
        {!offline && (
          <Field label="How hard the AI thinks" hint="More thorough takes longer and costs more. Standard suits most books.">
            <Segmented
              value={thinking}
              options={[
                { value: 'low', label: 'Quicker' },
                { value: 'standard', label: 'Standard' },
                { value: 'high', label: 'More thorough' },
                ...(thinking === 'custom' ? [{ value: 'custom', label: 'Your own settings' }] : []),
              ]}
              onChange={(v) => {
                if (v === 'custom') return;
                const models = Object.fromEntries(TIERS.map((t) => [t, { ...tier(t), effort: v === 'standard' ? base(t) : v }]));
                setB({ ...b, models: { ...b.models, ...models } as Book['models'] });
              }}
            />
          </Field>
        )}
        <Field
          label="How the AI uses your scene plans"
          hint={(b.writing?.plan_use ?? 'freely') === 'freely' ? 'The AI is told what the scene is for, where it must end and what comes out in it, and finds its own way there. In our tests this gave clearly better scenes.' : 'The AI follows the steps in each scene plan, in order. Choose this if you have worked out the steps yourself and want them kept.'}
        >
          <Segmented
            value={b.writing?.plan_use ?? 'freely'}
            options={[
              { value: 'freely', label: 'Finds its own way' },
              { value: 'closely', label: 'Follows every step' },
            ]}
            onChange={(v) => setB({ ...b, writing: { ...b.writing, plan_use: v as 'freely' | 'closely' } })}
          />
        </Field>
        {offline && <div className="banner warning" style={{ marginBottom: 0 }}><Cpu /><div className="banner-body"><span className="banner-title">Offline models</span><span>Placeholder output for trying the app. No API calls, no cost.</span></div></div>}
        {!offline && (
        <details className="advanced">
          <summary>Advanced: choose the models yourself</summary>
          <div className="stack">
          <p className="muted">Each job uses one of four tiers. You can assign the same model to several tiers. Prices are estimates in dollars per million tokens.</p>
        {TIERS.map((t) => {
            const m = tier(t);
            return (
              <div key={t} className="grid-3" style={{ gridTemplateColumns: '100px 1.4fr 1fr 1fr 1fr', alignItems: 'end' }}>
                <div style={{ paddingBottom: 8 }}>
                  <Badge kind="outline">{t}</Badge>
                </div>
                <Field label="Model">
                  <input className="input mono" value={m.model} placeholder={m.provider === 'codex' ? 'Account default' : 'Model ID'} onChange={(e) => setTier(t, { model: e.target.value })} />
                </Field>
                <Field label="Provider">
                  <select className="select" value={m.provider} onChange={(e) => setTier(t, e.target.value === 'codex' ? CODEX_MODELS[t] : e.target.value === 'openai' ? defaults[t] : { provider: e.target.value, model: e.target.value === 'anthropic' ? 'claude-sonnet-5-5' : '', effort: undefined, base_url: undefined, api_key_env: undefined, price_in: 0, price_out: 0 })}>
                    <option value="openai">OpenAI Responses API</option>
                    <option value="codex">Codex subscription</option>
                    <option value="anthropic">Anthropic</option>
                    <option value="openai-compatible">OpenAI-compatible</option>
                  </select>
                </Field>
                <Field label="Effort">
                  <select className="select" value={m.effort ?? 'medium'} onChange={(e) => setTier(t, { effort: e.target.value })}>
                    {['low', 'medium', 'high', 'xhigh', 'max'].map((x) => (
                      <option key={x}>{x}</option>
                    ))}
                  </select>
                </Field>
                <Field label="$ / M tokens in · out">
                  <div className="row">
                    <input className="input num" type="number" step={0.1} disabled={m.provider === 'codex'} value={m.provider === 'codex' ? 0 : m.price_in ?? 0} onChange={(e) => setTier(t, { price_in: Number(e.target.value) })} />
                    <input className="input num" type="number" step={0.1} disabled={m.provider === 'codex'} value={m.provider === 'codex' ? 0 : m.price_out ?? 0} onChange={(e) => setTier(t, { price_out: Number(e.target.value) })} />
                  </div>
                </Field>
                {(m.provider === 'openai-compatible' || m.provider === 'openai' || m.provider === 'anthropic') && (
                  <>
                    <div />
                    <Field label="Base URL">
                      <input className="input mono" value={m.base_url ?? ''} onChange={(e) => setTier(t, { base_url: e.target.value })} placeholder="https://api.example.com/v1" />
                    </Field>
                    <Field label="Key variable (advanced)" hint="Leave blank to use the key above. Only the name of an environment variable goes here, never the key.">
                      <input className="input mono" value={m.api_key_env ?? ''} onChange={(e) => setTier(t, { api_key_env: e.target.value })} placeholder={m.provider === 'anthropic' ? 'ANTHROPIC_API_KEY' : 'OPENAI_API_KEY'} />
                    </Field>
                  </>
                )}
              </div>
            );
          })}
          <>
            <div className="section-title">Which model each job uses</div>
            <div className="grid-3">
              {AGENTS.filter((a) => p?.film ? ['planner', 'writer', 'reader', 'reviser', 'judge'].includes(a) : a !== 'editor' || !p?.life).map((a) => (
                <Field key={a} label={a}>
                  <div className="row">
                    <select className="select" aria-label={`${a} tier`} value={b.agents[a] ?? DEFAULT_AGENT_TIERS[a]} onChange={(e) => setB({ ...b, agents: { ...b.agents, [a]: e.target.value as never } })}>
                      {TIERS.map((t) => (
                        <option key={t}>{t}</option>
                      ))}
                    </select>
                    <select
                      className="select"
                      aria-label={`${a} effort`}
                      value={b.efforts?.[a] ?? ''}
                      onChange={(e) => {
                        const efforts = { ...(b.efforts ?? {}) } as Record<string, string>;
                        if (e.target.value) efforts[a] = e.target.value;
                        else delete efforts[a];
                        setB({ ...b, efforts: efforts as Book['efforts'] });
                      }}
                    >
                      <option value="">{DEFAULT_AGENT_EFFORT[a] ? `${DEFAULT_AGENT_EFFORT[a]} effort (default)` : 'tier’s effort'}</option>
                      {EFFORTS.map((x) => (
                        <option key={x} value={x}>
                          {x} effort
                        </option>
                      ))}
                    </select>
                  </div>
                </Field>
              ))}
            </div>
            <p className="muted">Effort is how long a model thinks before it answers, and most of the wait. The judge gives a one-line verdict, so it runs at low; the writer drafts at medium because the scene is already planned on its card.</p>
            <div className="section-title">Scene writer (optional)</div>
            <p className="muted">A model just for drafting scenes, instead of the writer’s tier: a fiction-tuned or open-weight model behind an OpenAI-compatible endpoint, say. Leave the model blank to use the tier.</p>
            <div className="grid-3" style={{ alignItems: 'end' }}>
              <Field label="Model">
                <input
                  className="input mono"
                  value={b.models.writer?.model ?? ''}
                  placeholder="Uses the writer’s tier"
                  onChange={(e) => {
                    const { writer: prev, ...rest } = b.models;
                    setB({ ...b, models: e.target.value ? { ...rest, writer: { provider: 'openai-compatible', price_in: 0, price_out: 0, ...(prev ?? {}), model: e.target.value } } : rest });
                  }}
                />
              </Field>
              <Field label="Base URL">
                <input className="input mono" disabled={!b.models.writer} value={b.models.writer?.base_url ?? ''} placeholder="http://localhost:8080/v1" onChange={(e) => b.models.writer && setB({ ...b, models: { ...b.models, writer: { ...b.models.writer, base_url: e.target.value || undefined } } })} />
              </Field>
              <Field label="Key variable">
                <input className="input mono" disabled={!b.models.writer} value={b.models.writer?.api_key_env ?? ''} placeholder="None for a local server" onChange={(e) => b.models.writer && setB({ ...b, models: { ...b.models, writer: { ...b.models.writer, api_key_env: e.target.value || undefined } } })} />
              </Field>
            </div>
          </>
          </div>
        </details>
        )}
        <div>
          <Button variant="primary" icon={<Check />} onClick={() => save(() => put('/book', { book: b }))}>
            Save
          </Button>
        </div>
      </div>
      <div className="card">
        <div className="card-head">
          <h3>Cost</h3>
          <Badge kind="accent">{money(p!.costs.total_usd)} spent</Badge>
        </div>
        {p!.book.adaptive?.enabled && p!.book.adaptive.form ? <p className="muted">
          Direct writing has {money(p!.estimate.adaptive_remaining_usd ?? 0)} left at your model prices.
          The number of chapters is open. Codex uses subscription quota.
        </p> : <>
        <table className="table" style={{ boxShadow: 'none' }}>
          <thead>
            <tr>
              <th>Still to do</th>
              <th>Model</th>
              <th style={{ textAlign: 'right' }}>Calls</th>
              <th style={{ textAlign: 'right' }}>Estimate</th>
            </tr>
          </thead>
          <tbody>
            {p!.estimate.lines.map((l) => (
              <tr key={l.stage} style={{ cursor: 'default' }}>
                <td>{l.stage}</td>
                <td className="mono muted">{l.model}</td>
                <td className="num" style={{ textAlign: 'right' }}>{l.calls}</td>
                <td className="num" style={{ textAlign: 'right' }}>{money(l.cost_usd)}</td>
              </tr>
            ))}
            <tr style={{ cursor: 'default' }}>
              <td colSpan={3}>
                <strong>Total to finish</strong>
              </td>
              <td className="num" style={{ textAlign: 'right' }}>
                <strong>{money(p!.estimate.total_usd)}</strong>
              </td>
            </tr>
          </tbody>
        </table>
        {p!.estimate.adaptive_remaining_usd !== undefined && <p className="muted">The remaining allowance for adaptive writing is {money(p!.estimate.adaptive_remaining_usd)} in addition to this estimate.</p>}
        </>}
      </div>
    </div>
  );
}

function PromptSettings() {
  const save = useSaver();
  const [prompts, setPrompts] = useState<{ name: string; text: string; builtin: string; overridden: boolean }[]>([]);
  const [sel, setSel] = useState('writer');
  const [text, setText] = useState('');
  const load = () =>
    get('/prompts').then((ps) => {
      setPrompts(ps);
      setText(ps.find((x: { name: string }) => x.name === sel)?.text ?? '');
    });
  useEffect(() => {
    load();
  }, []);
  useEffect(() => setText(prompts.find((x) => x.name === sel)?.text ?? ''), [sel]);
  const cur = prompts.find((x) => x.name === sel);
  return (
    <div className="card stack">
      <div className="row">
        <h3 className="grow">Agent prompts</h3>
        <select className="select" style={{ width: 180 }} value={sel} onChange={(e) => setSel(e.target.value)}>
          {prompts.map((x) => (
            <option key={x.name} value={x.name}>
              {x.name}
              {x.overridden ? ' (edited)' : ''}
            </option>
          ))}
        </select>
      </div>
      <p className="muted">Plain Markdown. Edits are saved to prompts/{sel}.md in your book and used instead of the built-in prompt. The intent and its hard rules are always added on top.</p>
      <textarea className="textarea prompt-editor" value={text} onChange={(e) => setText(e.target.value)} />
      <div className="btn-row">
        <Button variant="primary" icon={<Check />} onClick={() => save(() => put(`/prompts/${sel}`, { text }).then(load), 'Prompt saved')}>
          Save prompt
        </Button>
        {cur?.overridden && (
          <Button variant="ghost" icon={<RotateCcw />} onClick={() => save(() => put(`/prompts/${sel}`, { reset: true }).then(load), 'Reset to built-in')}>
            Reset to built-in
          </Button>
        )}
      </div>
    </div>
  );
}

function Appearance() {
  const [theme, setTheme] = useState<string>(() => loadPref('theme', 'system'));
  const [size, setSize] = useState<number>(() => loadPref('proseSize', 19));
  const [measure, setMeasure] = useState<number>(() => loadPref('measure', 66));
  const apply = (t: string) => {
    setTheme(t);
    savePref('theme', t);
    try {
      localStorage.setItem('ne.theme', t);
    } catch {
      // ignore
    }
    if (t === 'system') delete document.documentElement.dataset.theme;
    else document.documentElement.dataset.theme = t;
  };
  useEffect(() => {
    document.documentElement.style.setProperty('--prose-size', `${size}px`);
    savePref('proseSize', size);
  }, [size]);
  useEffect(() => {
    document.documentElement.style.setProperty('--prose-measure', `${measure}ch`);
    savePref('measure', measure);
  }, [measure]);
  return (
    <div className="card stack lg">
      <Field label="Theme">
        <Segmented
          value={theme}
          options={[
            { value: 'system', label: 'System' },
            { value: 'light', label: 'Light' },
            { value: 'dark', label: 'Dark' },
          ]}
          onChange={apply}
        />
      </Field>
      <Field label={`Prose size · ${size}px`}>
        <input type="range" min={16} max={23} value={size} onChange={(e) => setSize(Number(e.target.value))} />
      </Field>
      <Field label={`Line length · ${measure} characters`} hint="50–75 characters reads best.">
        <input type="range" min={50} max={80} value={measure} onChange={(e) => setMeasure(Number(e.target.value))} />
      </Field>
      <div className="prose-readonly" style={{ maxWidth: `${measure}ch` }}>
        <p>The water below them made small sounds against the wall, nothing more. She found she was crying, and that she did not mind.</p>
      </div>
    </div>
  );
}

/** A life story's own settings: whose life, when they were born, who the book is for, how long sessions run. */
function LifeSettingsCard() {
  const { project: p } = useApp();
  const save = useSaver();
  const saved = p!.book.life;
  const [l, setL] = useState(saved);
  const savedKey = JSON.stringify(saved);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => setL(saved), [savedKey]);
  return (
    <div className="card stack">
      <div className="card-head">
        <h3>Life story</h3>
      </div>
      <div className="grid-2">
        <Field label="Year of birth" hint="For ages on the timeline.">
          <input className="input" value={l.born} placeholder="1948" onChange={(e) => setL({ ...l, born: e.target.value.trim() })} />
        </Field>
        <Field label="Who it is for">
          <select className="select" value={l.audience} onChange={(e) => setL({ ...l, audience: e.target.value as typeof l.audience })}>
            <option value="family">Family and friends</option>
            <option value="public">Publishing it</option>
          </select>
        </Field>
        <Field label="Interview sessions">
          <select className="select" value={l.session_minutes} onChange={(e) => setL({ ...l, session_minutes: Number(e.target.value) })}>
            {[15, 20, 30, 45, 60].map((m) => (
              <option key={m} value={m}>
                About {m} minutes
              </option>
            ))}
          </select>
        </Field>
        <Field label="Follow-up questions">
          <select className="select" value={l.push} onChange={(e) => setL({ ...l, push: e.target.value as typeof l.push })}>
            <option value="gentle">Gentle</option>
            <option value="thorough">Thorough</option>
          </select>
        </Field>
      </div>
      <div>
        <Button icon={<Check />} onClick={() => save(() => put('/life/settings', { life: l }))}>
          Save
        </Button>
      </div>
    </div>
  );
}
