import { useEffect, useState } from 'react';
import { Check, KeyRound } from 'lucide-react';
import { del, get, put } from '../lib/api';
import { errorMessage, useApp } from '../lib/app';
import { Badge, Button } from './ui';

type Provider = 'openai' | 'anthropic';
interface KeyStatus {
  provider: Provider;
  label: string;
  variable: string;
  source: 'app' | 'environment' | null;
  hint: string | null;
}

const WHERE: Record<Provider, { url: string; host: string }> = {
  openai: { url: 'https://platform.openai.com/api-keys', host: 'platform.openai.com/api-keys' },
  anthropic: { url: 'https://console.anthropic.com/settings/keys', host: 'console.anthropic.com' },
};

/**
 * The one place to enter an API key. The key is checked with the provider before it is
 * saved, kept on this computer only (never in a book), and used at once: no restart.
 */
export function ApiKeyCard({ provider = 'openai', compact = false }: { provider?: Provider; compact?: boolean }) {
  const { toast } = useApp();
  const [status, setStatus] = useState<KeyStatus | null>(null);
  const [value, setValue] = useState('');
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const pick = (all: KeyStatus[]) => setStatus(all.find((s) => s.provider === provider) ?? null);
  useEffect(() => {
    get<KeyStatus[]>('/keys').then(pick, () => undefined);
  }, [provider]);

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      pick(await put<KeyStatus[]>(`/keys/${provider}`, { key: value }));
      setValue('');
      setEditing(false);
      toast({ kind: 'success', message: `${status?.label ?? 'API'} key saved`, detail: 'Quillgon will use this key immediately. The key check does not measure available credit.' });
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    setBusy(true);
    try {
      pick(await del<KeyStatus[]>(`/keys/${provider}`));
      toast({ kind: 'success', message: 'Key removed from this computer' });
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const label = status?.label ?? (provider === 'openai' ? 'OpenAI' : 'Anthropic');
  const has = !!status?.source;
  const showInput = !has || editing;

  return (
    <div className={compact ? 'stack' : 'card stack'}>
      <div className="row">
        {!compact && <h3 className="grow">{label} API key</h3>}
        {compact && <strong className="grow">{label} API key</strong>}
        {has ? (
          <Badge kind="success" icon={<Check />}>
            {status!.source === 'app' ? 'Saved' : 'Configured'} · ends {status!.hint}
          </Badge>
        ) : (
          <Badge kind="warning">Not set</Badge>
        )}
      </div>
      {has && !editing && (
        <div className="row">
          <span className="muted grow">
            {status!.source === 'app' ? 'Saved on this computer and used for every book.' : `Using a key set up outside Quillgon on this computer (${status!.variable}).`}
          </span>
          <Button size="sm" onClick={() => setEditing(true)} disabled={busy}>
            Replace
          </Button>
          {status!.source === 'app' && (
            <Button size="sm" variant="ghost" onClick={remove} disabled={busy}>
              Remove
            </Button>
          )}
        </div>
      )}
      {has && !editing && !compact && provider === 'openai' && (
        <p className="muted" style={{ margin: 0 }}>
          Check this API organisation’s{' '}
          <a href="https://platform.openai.com/settings/organization/analytics/spend" target="_blank" rel="noreferrer">spending by key</a>{' '}
          and <a href="https://platform.openai.com/settings/organization/billing/credit-grants" target="_blank" rel="noreferrer">credit grants</a>.
          Quillgon estimates costs before credits.
        </p>
      )}
      {showInput && (
        <>
          <div className="row">
            <input
              className="input mono grow"
              type="password"
              autoComplete="off"
              spellCheck={false}
              aria-label={`${label} API key`}
              placeholder={provider === 'openai' ? 'sk-…' : 'sk-ant-…'}
              value={value}
              onChange={(e) => (setValue(e.target.value), setError(null))}
              onKeyDown={(e) => e.key === 'Enter' && value.trim() && !busy && void save()}
            />
            <Button variant="primary" icon={<KeyRound />} onClick={save} disabled={!value.trim() || busy}>
              {busy ? 'Checking…' : 'Save key'}
            </Button>
            {editing && (
              <Button variant="ghost" onClick={() => (setEditing(false), setValue(''), setError(null))} disabled={busy}>
                Cancel
              </Button>
            )}
          </div>
          {provider === 'openai' && !!value && (
            <p className="muted" aria-live="polite" style={{ margin: 0 }}>
              {value.replace(/\s/g, '').length} characters entered. Paste the full secret once, including the prefix.
            </p>
          )}
          {error && (
            <p role="alert" style={{ color: 'var(--danger)', margin: 0 }}>
              {error}
            </p>
          )}
          <p className="muted" style={{ margin: 0 }}>
            An API key is a password that lets Quillgon use {label}’s AI on your account. Create one at{' '}
            <a href={WHERE[provider].url} target="_blank" rel="noreferrer">
              {WHERE[provider].host}
            </a>{' '}
            and paste it here. Quillgon checks the key with {label} and keeps it on this computer, outside your book. {provider === 'openai' ? <>
              OpenAI bills the API organisation that owns this key. Eligible ChatGPT subscribers can{' '}
              <a href="https://help.openai.com/en/articles/20001626-api-credits-benefit-for-eligible-chatgpt-subscriptions" target="_blank" rel="noreferrer">
                claim API credits
              </a>{' '}in ChatGPT Settings → Billing. Check the organisation before linking.
            </> : 'Anthropic bills API usage separately from a Claude subscription.'}
          </p>
        </>
      )}
    </div>
  );
}
