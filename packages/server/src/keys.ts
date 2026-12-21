import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/**
 * API keys the author enters in the app, in one place. They live on this computer only
 * (QUILLGON_HOME/keys.json, readable by the owner alone), never in a book: books are git
 * repositories and get shared. A saved key is put into this process's environment under the
 * usual variable, so every caller that reads OPENAI_API_KEY (writing, covers, dictation)
 * uses it at once, with no restart. A key in the launch environment still works when none
 * is saved here.
 */
export const KEY_PROVIDERS = {
  openai: { variable: 'OPENAI_API_KEY', label: 'OpenAI' },
  anthropic: { variable: 'ANTHROPIC_API_KEY', label: 'Anthropic' },
} as const;
export type KeyProvider = keyof typeof KEY_PROVIDERS;

export interface KeyStatus {
  provider: KeyProvider;
  label: string;
  variable: string;
  /** Where the key in use came from: saved in the app, the launch environment, or nowhere. */
  source: 'app' | 'environment' | null;
  /** The last four characters, to tell keys apart. Never the key. */
  hint: string | null;
}

const home = () => process.env.QUILLGON_HOME || path.join(os.homedir(), '.quillgon');
const file = () => path.join(home(), 'keys.json');
/** Launch-environment values, kept so removing a saved key falls back to them. */
const launch: Partial<Record<string, string>> = {};
let loaded = false;

export const isKeyProvider = (p: unknown): p is KeyProvider => typeof p === 'string' && p in KEY_PROVIDERS;

function readSaved(): Partial<Record<KeyProvider, string>> {
  try {
    return JSON.parse(fs.readFileSync(file(), 'utf8'));
  } catch {
    return {};
  }
}

function writeSaved(keys: Partial<Record<KeyProvider, string>>) {
  fs.mkdirSync(home(), { recursive: true });
  fs.writeFileSync(file(), JSON.stringify(keys, null, 2), { mode: 0o600 });
  fs.chmodSync(file(), 0o600);
}

/** Put saved keys into the environment. Called once at server start; safe to call again. */
export function loadSavedKeys() {
  if (!loaded) {
    for (const { variable } of Object.values(KEY_PROVIDERS)) launch[variable] = process.env[variable];
    loaded = true;
  }
  const saved = readSaved();
  for (const [p, { variable }] of Object.entries(KEY_PROVIDERS) as [KeyProvider, (typeof KEY_PROVIDERS)[KeyProvider]][]) {
    if (saved[p]) process.env[variable] = saved[p];
  }
}

export function keyStatus(): KeyStatus[] {
  loadSavedKeys();
  const saved = readSaved();
  return (Object.entries(KEY_PROVIDERS) as [KeyProvider, (typeof KEY_PROVIDERS)[KeyProvider]][]).map(([provider, { variable, label }]) => {
    const value = process.env[variable];
    return { provider, label, variable, source: saved[provider] ? 'app' : value ? 'environment' : null, hint: value ? value.slice(-4) : null };
  });
}

/** Tidy a pasted key: quotes, "OPENAI_API_KEY=" prefixes, "Bearer ", whitespace and line breaks. */
export function cleanKey(raw: string): string {
  return raw
    .trim()
    .replace(/^export\s+/, '')
    .replace(/^[A-Z_]+\s*=\s*/, '')
    .replace(/^bearer\s+/i, '')
    .replace(/^["'`“”‘’]|["'`“”‘’]$/g, '')
    .replace(/[\s\u200b-\u200d\u2060]+/g, '');
}

/** Ask the provider whether it accepts the key. Throws a message fit to show the author. */
export async function checkKey(provider: KeyProvider, key: string, fetchImpl: typeof fetch = fetch): Promise<void> {
  const label = KEY_PROVIDERS[provider].label;
  let res: Response;
  try {
    res =
      provider === 'openai'
        ? await fetchImpl(`${(process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1').replace(/\/$/, '')}/models`, { headers: { authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(15_000) })
        : await fetchImpl('https://api.anthropic.com/v1/models', { headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01' }, signal: AbortSignal.timeout(15_000) });
  } catch {
    throw new KeyError(`Could not reach ${label} to check the key. Check your internet connection and try again.`);
  }
  if (res.ok) return;
  if (provider === 'openai' && (res.status === 401 || res.status === 403)) {
    // Never echo the provider's message. It may contain part of a credential.
    const payload = await res.json().catch(() => null) as { error?: { code?: string; message?: string } } | null;
    const code = payload?.error?.code;
    const message = payload?.error?.message ?? '';
    if (/missing scopes|api\.model\.read|insufficient permissions/i.test(message) || code === 'insufficient_permissions')
      throw new KeyError('OpenAI denied permission to list models. Check the key’s project and its Models read and Responses write permissions.');
    if (/IP address|allowlist/i.test(message)) throw new KeyError('The OpenAI project restricts the network addresses that can use this key. Check the project’s IP settings.');
    if (/missing bearer|authentication header/i.test(message)) throw new KeyError('OpenAI received no authentication header. Check the API endpoint or network proxy.');
    if (code === 'invalid_api_key') throw new KeyError('OpenAI did not accept this value (invalid_api_key). Copy the full secret from the key creation screen or your password manager. Check that the paste is complete.');
    if (code === 'organization_deactivated' || code === 'account_deactivated' || /deactivated|disabled organization/i.test(message))
      throw new KeyError('OpenAI reports the account or organisation is inactive. Check the API project in the OpenAI dashboard.');
  }
  if (res.status === 401) throw new KeyError(`${label} did not accept this key. Copy it again from your ${label} account (it may have been revoked or only partly copied).`);
  if (res.status === 403) throw new KeyError(`${label} accepted the key but it lacks permission. Check the key's project and permissions in your ${label} account.`);
  if (res.status === 429) return; // Valid key, rate-limited or out of credit: the call itself will say which.
  throw new KeyError(`${label} returned an error (${res.status}) while checking the key. Try again in a moment.`);
}

export class KeyError extends Error {}

/** Check, then save and use at once. Returns the new status. */
export async function saveKey(provider: KeyProvider, raw: string, fetchImpl?: typeof fetch): Promise<KeyStatus[]> {
  const key = cleanKey(raw);
  if (!key) throw new KeyError('Paste a key first.');
  if (provider === 'openai' && /…|\.{2,}|\*{2,}|•|⦁/.test(key)) throw new KeyError('This looks like a masked copy. The key list hides most of the secret. Use the full value saved when you created it.');
  if (provider === 'openai' && (key.startsWith('sk-proj-') && key.indexOf('sk-proj-', 1) > 0 || key.startsWith('sk-ant-')))
    throw new KeyError('Check for a duplicate paste or a key from another provider. Clear the field before pasting once.');
  if (provider === 'openai' && /[^\x21-\x7e]/.test(key)) throw new KeyError('This paste contains a non-standard character. Copy directly from the source, without retyping or formatting.');
  if (provider === 'openai' && !key.startsWith('sk-')) throw new KeyError('OpenAI keys start with "sk-". Copy the key from platform.openai.com/api-keys.');
  if (provider === 'anthropic' && !key.startsWith('sk-ant-')) throw new KeyError('Anthropic keys start with "sk-ant-". Copy the key from console.anthropic.com.');
  await checkKey(provider, key, fetchImpl);
  loadSavedKeys();
  writeSaved({ ...readSaved(), [provider]: key });
  process.env[KEY_PROVIDERS[provider].variable] = key;
  return keyStatus();
}

export function removeKey(provider: KeyProvider): KeyStatus[] {
  loadSavedKeys();
  const saved = readSaved();
  delete saved[provider];
  writeSaved(saved);
  const { variable } = KEY_PROVIDERS[provider];
  if (launch[variable]) process.env[variable] = launch[variable];
  else delete process.env[variable];
  return keyStatus();
}
