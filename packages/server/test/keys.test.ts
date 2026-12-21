import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanKey, keyStatus, saveKey } from '../src/keys.js';

const ok = (async () => new Response('{}', { status: 200 })) as unknown as typeof fetch;
const rejected = (async () => new Response('{}', { status: 401 })) as unknown as typeof fetch;

describe('API keys entered in the app', () => {
  const env = { home: process.env.QUILLGON_HOME, key: process.env.OPENAI_API_KEY };
  let home: string;
  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'keys-'));
    process.env.QUILLGON_HOME = home;
  });
  afterEach(() => {
    process.env.QUILLGON_HOME = env.home;
    if (env.key === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = env.key;
  });

  it('tidies what people paste', () => {
    expect(cleanKey('  "sk-abc123"\n')).toBe('sk-abc123');
    expect(cleanKey('export OPENAI_API_KEY=sk-abc123')).toBe('sk-abc123');
    expect(cleanKey('Bearer sk-abc\n123')).toBe('sk-abc123');
  });

  it('checks, saves privately, and uses a key at once', async () => {
    const status = await saveKey('openai', ' sk-test-key-1234 ', ok);
    expect(process.env.OPENAI_API_KEY).toBe('sk-test-key-1234');
    expect(status.find((s) => s.provider === 'openai')).toMatchObject({ source: 'app', hint: '1234' });
    const file = path.join(home, 'keys.json');
    expect(fs.statSync(file).mode & 0o777).toBe(0o600);
    // Status never carries the key itself.
    expect(JSON.stringify(keyStatus())).not.toContain('sk-test-key-1234');
  });

  it('refuses a key the provider rejects, or that is not a key at all, and saves nothing', async () => {
    await expect(saveKey('openai', 'sk-wrong', rejected)).rejects.toThrow(/did not accept/);
    await expect(saveKey('openai', 'OPENAI_API_KEY', ok)).rejects.toThrow(/start with "sk-"/);
    expect(fs.existsSync(path.join(home, 'keys.json'))).toBe(false);
  });

  it('diagnoses clipped or restricted keys without exposing a provider message or storing a rejected key', async () => {
    const transport = vi.fn(async () => Response.json({ error: { code: 'invalid_api_key', message: 'redacted-example-string' } }, { status: 401 }));
    expect(cleanKey('“sk-proj-abc\u200b123”')).toBe('sk-proj-abc123');
    await expect(saveKey('openai', 'sk-proj-abc…def', transport)).rejects.toThrow(/masked/);
    await expect(saveKey('openai', 'sk-proj-firstsk-proj-second', transport)).rejects.toThrow(/duplicate/);
    expect(transport).not.toHaveBeenCalled();
    const failure = await saveKey('openai', 'sk-proj-wrong', transport).catch((e) => e.message);
    expect(failure).toMatch(/invalid_api_key/);
    expect(failure).not.toMatch(/redacted-example-string|sk-proj-wrong/);
    transport.mockImplementationOnce(async () => Response.json({ error: { message: 'Missing scopes: api.model.read' } }, { status: 401 }));
    await expect(saveKey('openai', 'sk-proj-restricted', transport)).rejects.toThrow(/permission to list models/);
    expect(fs.existsSync(path.join(home, 'keys.json'))).toBe(false);
  });

  it('falls back to the launch environment when the saved key is removed', async () => {
    process.env.OPENAI_API_KEY = 'sk-from-env-9999';
    // A fresh module, so it records this launch environment.
    vi.resetModules();
    const keys = await import('../src/keys.js');
    await keys.saveKey('openai', 'sk-saved-1111', ok);
    expect(process.env.OPENAI_API_KEY).toBe('sk-saved-1111');
    const after = keys.removeKey('openai');
    expect(process.env.OPENAI_API_KEY).toBe('sk-from-env-9999');
    expect(after.find((s: { provider: string }) => s.provider === 'openai')).toMatchObject({ source: 'environment', hint: '9999' });
  });
});
