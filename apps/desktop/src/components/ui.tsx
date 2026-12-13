import { Children, cloneElement, isValidElement, useEffect, useId, useRef, useState, type ButtonHTMLAttributes, type ReactElement, type ReactNode, type Ref } from 'react';
import { Check, CircleAlert, CircleDashed, Lock, Plus, Square, X } from 'lucide-react';
import { cx, hue } from '../lib/util';
import type { Job, SyncState } from '../lib/types';
import { useEscape, useFocusTrap } from '../lib/layers';
import { stopJob } from '../lib/api';
import { elapsedText, jobHint, stageName } from '../lib/job-labels';

type BtnProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  ref?: Ref<HTMLButtonElement>;
  variant?: 'primary' | 'ghost' | 'danger' | 'success' | 'default';
  size?: 'sm' | 'lg';
  icon?: ReactNode;
  kbd?: string;
  iconOnly?: boolean;
  tip?: string;
};

export function Button({ variant = 'default', size, icon, kbd, iconOnly, tip, className, children, ...rest }: BtnProps) {
  const b = (
    <button
      {...rest}
      aria-label={rest['aria-label'] ?? (iconOnly ? tip : undefined)}
      className={cx('btn', variant !== 'default' && variant, size, iconOnly && 'icon', className)}
    >
      {icon}
      {!iconOnly && children}
      {kbd && !iconOnly && <span className="kbd">{kbd}</span>}
    </button>
  );
  return tip ? <Tooltip label={tip} kbd={kbd}>{b}</Tooltip> : b;
}

export function Tooltip({ label, kbd, children }: { label: string; kbd?: string; children: ReactNode }) {
  return (
    <span className="tooltip-host">
      {children}
      <span className="tooltip" role="tooltip">
        {label}
        {kbd && <span className="kbd">{kbd}</span>}
      </span>
    </span>
  );
}

export function Kbd({ children }: { children: ReactNode }) {
  return <span className="kbd">{children}</span>;
}

export function Badge({ kind, children, icon }: { kind?: 'success' | 'warning' | 'danger' | 'info' | 'accent' | 'outline'; children: ReactNode; icon?: ReactNode }) {
  return (
    <span className={cx('badge', kind)}>
      {icon}
      {children}
    </span>
  );
}

export function Chip({ id, children, title }: { id: string; children: ReactNode; title?: string }) {
  return (
    <span className="chip" style={{ '--h': hue(id) } as React.CSSProperties} title={title}>
      <span className="swatch" />
      {children}
    </span>
  );
}

export function Avatar({ id, name, size }: { id: string; name: string; size?: 'lg' | 'xl' }) {
  return (
    <span className={cx('avatar', size)} style={{ '--h': hue(id) } as React.CSSProperties} title={name}>
      {name.charAt(0).toUpperCase()}
    </span>
  );
}

const SYNC_LABEL: Record<SyncState, string> = {
  in_sync: 'Matches its plan',
  card_ahead: 'Plan changed since this was written',
  prose_ahead: 'You edited the text',
  conflict: 'Plan and text both changed',
  unwritten: 'Not written yet',
};
const SYNC_HELP: Record<SyncState, string> = {
  in_sync: 'The text matches the plan for this scene',
  card_ahead: 'The plan for this scene changed after the text was written',
  prose_ahead: 'You edited the text. Use “Check what changed” so the rest of the book knows',
  conflict: 'Both the plan and the text changed. Choose which one is right before writing more',
  unwritten: 'No text yet',
};
export function SyncBadge({ state, compact }: { state: SyncState; compact?: boolean }) {
  return (
    <span className={cx('sync', state)} title={SYNC_HELP[state]}>
      {state === 'unwritten' ? <CircleDashed size={11} /> : <span className={cx('dot', state === 'conflict' && 'pulse')} />}
      {!compact && SYNC_LABEL[state]}
    </span>
  );
}
export const syncLabel = (s: SyncState) => SYNC_LABEL[s];

export function StatusBadge({ status, lock }: { status: string; lock?: string }) {
  return (
    <span className="row" style={{ gap: 4 }}>
      {status === 'approved' && <Badge kind="success" icon={<Check />}>Approved</Badge>}
      {status === 'draft' && <Badge>Draft</Badge>}
      {(status === 'locked' || (lock && lock !== 'none')) && (
        <Badge kind="info" icon={<Lock />}>
          {lock && lock !== 'none' && lock !== 'both' ? (lock === 'card' ? 'Plan locked' : 'Text locked') : 'Locked'}
        </Badge>
      )}
    </span>
  );
}

export function Empty({ icon, title, children, actions }: { icon: ReactNode; title: string; children?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="empty">
      <div className="empty-icon">{icon}</div>
      <h3>{title}</h3>
      {children && <p>{children}</p>}
      {actions && <div className="btn-row">{actions}</div>}
    </div>
  );
}

/**
 * Something is being worked on: what, which part, how far, and for how long. A job that can be
 * stopped between items offers Stop; one that says nothing of its own says how long it
 * usually takes, so a long quiet wait does not look stuck.
 */
export function Working({ job, fallback }: { job?: Job | null; fallback?: string }) {
  // Counts up, so coming back to a long job shows it is still going and for how long.
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((x) => x + 1), 1000);
    return () => clearInterval(t);
  }, []);
  const ms = job?.started ? Date.now() - job.started : 0;
  const elapsed = ms >= 5000 ? elapsedText(ms) : '';
  const hint = job ? jobHint(job) : undefined;
  const counted = job?.total && job.total > 1 ? { done: job.done ?? 0, total: job.total } : null;
  return (
    <div className="working" role="status" aria-live="polite">
      <span className="spinner" />
      <div className="working-text">
        <div className="stage">{job ? (job.stage === 'starting' && fallback ? fallback : stageName(job.stage, job.name)) : fallback ?? 'Working…'}</div>
        {(job?.detail || elapsed) && <div className="detail">{[job?.detail, elapsed && `running for ${elapsed}`].filter(Boolean).join(' · ')}</div>}
        {hint && <div className="detail">{hint}</div>}
        {counted && (
          <div className="working-bar" role="progressbar" aria-valuemin={0} aria-valuemax={counted.total} aria-valuenow={counted.done} aria-label={`${counted.done} of ${counted.total} done`}>
            <span style={{ width: `${Math.round((counted.done / counted.total) * 100)}%` }} />
          </div>
        )}
      </div>
      {job?.stoppable && <StopButton job={job} />}
    </div>
  );
}

/** Stop a job between items. It finishes the item it is on, so nothing is left half-written. */
export function StopButton({ job, compact }: { job: Job; compact?: boolean }) {
  const [asked, setAsked] = useState(false);
  const stopping = asked || !!job.stopping;
  return (
    <button
      type="button"
      className={cx('btn sm', compact && 'ghost')}
      disabled={stopping}
      title="Finishes the step it is on, then stops. Everything already done is kept."
      onClick={(e) => {
        e.stopPropagation();
        setAsked(true);
        stopJob(job.id).catch(() => setAsked(false));
      }}
    >
      <Square /> {stopping ? 'Stopping…' : 'Stop'}
    </button>
  );
}

export { stageName };

/**
 * Work that did not finish, shown where it was started and kept until it is retried or
 * dismissed: what went wrong in plain words, and a way to try again.
 */
export function JobError({ failure, onRetry, onDismiss }: { failure?: { message: string; technical?: string } | null; onRetry?: () => void; onDismiss?: () => void }) {
  if (!failure) return null;
  return (
    <div className="job-error" role="alert">
      <CircleAlert />
      <div className="job-error-text">
        <strong>That didn’t finish</strong>
        <div title={failure.technical}>{failure.message}</div>
      </div>
      {onRetry && (
        <Button size="sm" onClick={onRetry}>
          Try again
        </Button>
      )}
      {onDismiss && <Button size="sm" variant="ghost" iconOnly icon={<X />} tip="Dismiss" onClick={onDismiss} />}
    </div>
  );
}


export function Dialog({ title, onClose, children, footer, wide }: { title: ReactNode; onClose: () => void; children: ReactNode; footer?: ReactNode; wide?: boolean }) {
  return (
    <Layer kind="dialog" title={title} onClose={onClose} footer={footer} className={cx('dialog', wide && 'wide')}>
      {children}
    </Layer>
  );
}

export function Drawer({ title, onClose, children, footer }: { title: ReactNode; onClose: () => void; children: ReactNode; footer?: ReactNode }) {
  return (
    <Layer kind="drawer" title={title} onClose={onClose} footer={footer} className="drawer">
      {children}
    </Layer>
  );
}

/** A modal layer: closes on Escape only when topmost, traps focus, and restores it on close. */
function Layer({ kind, title, onClose, children, footer, className }: { kind: 'dialog' | 'drawer'; title: ReactNode; onClose: () => void; children: ReactNode; footer?: ReactNode; className: string }) {
  useEscape(onClose);
  const ref = useRef<HTMLElement>(null);
  useFocusTrap(ref);
  const titleId = useId();
  const Tag = kind === 'drawer' ? 'aside' : 'div';
  return (
    <>
      <div className="scrim" onClick={onClose} />
      <Tag ref={ref as React.RefObject<HTMLDivElement>} className={className} role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1}>
        <div className="dialog-head">
          <h2 id={titleId}>{title}</h2>
          <span className="grow" />
          <Button variant="ghost" iconOnly icon={<X />} tip="Close" kbd="Esc" onClick={onClose} />
        </div>
        <div className="dialog-body">{children}</div>
        {footer && <div className="dialog-foot">{footer}</div>}
      </Tag>
    </>
  );
}

export { useEscape };

const NATIVE_CONTROLS = new Set(['input', 'select', 'textarea']);

/**
 * A labelled form field. A single native control child is linked to the label with htmlFor;
 * anything else (list editors, tag pickers, segmented buttons) becomes a group named by the label.
 */
export function Field({ label, hint, children }: { label: ReactNode; hint?: ReactNode; children: ReactNode }) {
  const id = useId();
  const labelId = `${id}-label`;
  const hintId = hint ? `${id}-hint` : undefined;
  const only = Children.count(children) === 1 && isValidElement(children) ? (children as ReactElement<Record<string, unknown>>) : null;
  const native = only && typeof only.type === 'string' && NATIVE_CONTROLS.has(only.type) ? only : null;
  if (native) {
    const controlId = (native.props.id as string | undefined) ?? id;
    const describedBy = [native.props['aria-describedby'] as string | undefined, hintId].filter(Boolean).join(' ') || undefined;
    return (
      <div className="field">
        <label id={labelId} htmlFor={controlId}>
          {label}
        </label>
        {cloneElement(native, { id: controlId, 'aria-describedby': describedBy })}
        {hint && <span className="hint" id={hintId}>{hint}</span>}
      </div>
    );
  }
  return (
    <div className="field" role="group" aria-labelledby={labelId} aria-describedby={hintId}>
      <label id={labelId}>{label}</label>
      {children}
      {hint && <span className="hint" id={hintId}>{hint}</span>}
    </div>
  );
}

export function Segmented<T extends string>({ value, options, onChange }: { value: T; options: { value: T; label: ReactNode }[]; onChange: (v: T) => void }) {
  return (
    <div className="segmented" role="group">
      {options.map((o) => (
        <button key={o.value} aria-pressed={o.value === value} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** Ordered list of short texts (beats, rules, sample lines). */
export function ListEditor({ items, onChange, placeholder, numbered = true }: { items: string[]; onChange: (v: string[]) => void; placeholder?: string; numbered?: boolean }) {
  return (
    <div className="list-editor">
      {items.map((it, i) => (
        <div className="list-editor-row" key={i}>
          <span className="n">{numbered ? i + 1 : '•'}</span>
          <textarea
            className="textarea"
            rows={1}
            value={it}
            onChange={(e) => onChange(items.map((x, j) => (j === i ? e.target.value : x)))}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                const next = [...items.slice(0, i + 1), '', ...items.slice(i + 1)];
                onChange(next);
                requestAnimationFrame(() => (e.currentTarget.closest('.list-editor')?.querySelectorAll('textarea')[i + 1] as HTMLTextAreaElement | undefined)?.focus());
              }
              if (e.key === 'Backspace' && !it && items.length > 1) {
                e.preventDefault();
                onChange(items.filter((_, j) => j !== i));
              }
            }}
          />
          <Button variant="ghost" size="sm" iconOnly icon={<X />} tip="Remove" onClick={() => onChange(items.filter((_, j) => j !== i))} />
        </div>
      ))}
      <Button variant="ghost" size="sm" icon={<Plus />} onClick={() => onChange([...items, ''])} style={{ alignSelf: 'flex-start' }}>
        {placeholder ?? 'Add'}
      </Button>
    </div>
  );
}

/** Pick a set of ids from known options, shown as coloured chips. */
export function TagSelect({ value, options, onChange, placeholder = 'Add…' }: { value: string[]; options: { id: string; label: string }[]; onChange: (v: string[]) => void; placeholder?: string }) {
  const rest = options.filter((o) => !value.includes(o.id));
  return (
    <div className="tag-input">
      {value.map((id) => (
        <span className="chip" key={id} style={{ '--h': hue(id) } as React.CSSProperties}>
          {options.find((o) => o.id === id)?.label ?? id}
          <button aria-label={`Remove ${id}`} onClick={() => onChange(value.filter((x) => x !== id))}>
            <X />
          </button>
        </span>
      ))}
      {rest.length > 0 && (
        <select value="" onChange={(e) => e.target.value && onChange([...value, e.target.value])} aria-label={placeholder}>
          <option value="">{placeholder}</option>
          {rest.map((o) => (
            <option key={o.id} value={o.id}>
              {o.label}
            </option>
          ))}
        </select>
      )}
    </div>
  );
}

export function Ring({ value, max, label, sub }: { value: number; max: number; label: ReactNode; sub: ReactNode }) {
  const r = 58;
  const c = 2 * Math.PI * r;
  const pct = Math.max(0, Math.min(1, max ? value / max : 0));
  return (
    <div className="ring">
      <svg width="132" height="132" viewBox="0 0 132 132" aria-hidden>
        <circle cx="66" cy="66" r={r} fill="none" stroke="var(--surface-2)" strokeWidth="8" />
        <circle cx="66" cy="66" r={r} fill="none" stroke="var(--accent)" strokeWidth="8" strokeLinecap="round" strokeDasharray={`${c * pct} ${c}`} style={{ transition: 'stroke-dasharray 600ms var(--ease-out)' }} />
      </svg>
      <div className="ring-label">
        <div>
          <div className="big">{label}</div>
          <div className="small">{sub}</div>
        </div>
      </div>
    </div>
  );
}
