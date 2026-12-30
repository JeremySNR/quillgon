import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Book, Engine, adaptiveStatus, draftFromBrief, initProject, setAdaptive } from '@quillgon/core';
import {
  AnthropicBackend, ModelAdapter, ModelSuite, OpenAICompatibleBackend, OutputLimitError,
  type Backend, type UsageRecord,
} from '../src/index.js';

const mocks = vi.hoisted(() => ({ finalMessage: vi.fn() }));
vi.mock('@anthropic-ai/sdk', () => ({ default: class {
  messages = { stream: () => ({ finalMessage: mocks.finalMessage, on: () => undefined }) };
} }));
afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks(); });

const last = 'He closed the door.';
const price = { model: 'writer', price_in: 2, price_out: 10 };
const compatible = { ...price, provider: 'openai-compatible' as const, api_key_env: 'QUILLGON_UNUSED_TEST_API_KEY' };
function response(reason: string | null | undefined) {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({
    choices: [{ finish_reason: reason, message: { content: last } }],
    usage: { prompt_tokens: 1000, completion_tokens: 2000 },
  })));
}
const request = { agent: 'writer.fiction', tier: 'frontier' as const, slot: 'writer' as const, system: '', messages: [] };

describe('interrupted manuscripts', () => {
  it('does not save a convincing last sentence cut off by the provider, and can resume from the same brief', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fiction-limit-'));
    const store = await initProject(dir, { title: 'After', premise: 'Return a letter.', offline: true });
    try {
      await setAdaptive(store, { enabled: true, form: 'story' });
      const book = () => ({ ...store.book, models: { writer: compatible } });
      const usage: UsageRecord[] = [];
      const adapter = new ModelAdapter({ 'openai-compatible': new OpenAICompatibleBackend() }, book, (u) => usage.push(u));
      const engine = new Engine(store, new ModelSuite(adapter, { book, intent: () => store.project.intent }));
      response('length');
      await expect(draftFromBrief(engine)).rejects.toThrow(/output limit/);
      expect(usage).toMatchObject([{ ok: false, input_tokens: 1000, output_tokens: 2000, cost_usd: .022 }]);
      expect(adaptiveStatus(store).spent).toBeCloseTo(.022);
      expect(store.order()).toEqual([]);
      expect(store.book.stage).not.toBe('complete');
      expect(store.readReport('fiction-draft.json')).toBeNull();
      response('stop');
      await expect(draftFromBrief(engine)).resolves.toMatchObject({ complete: true, chapters: 1 });
      expect(store.scene('s001').prose?.body).toBe(last);
      expect(adaptiveStatus(store).spent).toBeCloseTo(.044);
    } finally {
      store.close();
    }
  });

  it.each(['content_filter', 'tool_calls', null])('declines explicit unfinished responses (%s)', async (reason) => {
    response(reason);
    const book = Book.parse({ title: 'T', models: { writer: compatible } });
    const adapter = new ModelAdapter({ 'openai-compatible': new OpenAICompatibleBackend() }, () => book);
    await expect(adapter.completeText(request)).rejects.toThrow(/before completing/);
  });

  it('still accepts a finished answer from a local server with no finish field', async () => {
    response(undefined);
    const book = Book.parse({ title: 'T', models: { writer: compatible } });
    const adapter = new ModelAdapter({ 'openai-compatible': new OpenAICompatibleBackend() }, () => book);
    expect(await adapter.completeText(request)).toBe(last);
  });

  it.each(['model_context_window_exceeded', 'max_tokens', 'pause_turn'])('discards an interrupted Anthropic text (%s) and records cache charges', async (reason) => {
    mocks.finalMessage.mockResolvedValueOnce({
      stop_reason: reason, model: 'writer', content: [{ type: 'text', text: last }],
      usage: { input_tokens: 50, output_tokens: 500, cache_read_input_tokens: 1000, cache_creation_input_tokens: 100 },
    });
    const book = Book.parse({ title: 'T', models: { writer: { ...price, provider: 'anthropic' } } });
    const usage: UsageRecord[] = [];
    const adapter = new ModelAdapter({ anthropic: new AnthropicBackend() }, () => book, (u) => usage.push(u));
    let billed = 0;
    await expect(adapter.withBudget(1, () => adapter.completeText(request), (delta) => { billed += delta; })).rejects.toThrow(/limit|stopped/);
    expect(usage).toMatchObject([{ ok: false, cost_usd: .00555 }]);
    expect(billed).toBeCloseTo(.00555, 6);
  });

  it('logs token use even when an OpenAI text response runs out of room', async () => {
    const backend: Backend = { provider: 'openai', async call() {
      throw new OutputLimitError('incomplete', true, { inputTokens: 1000, outputTokens: 2000, cacheReadTokens: 0, model: 'writer' });
    } };
    const book = Book.parse({ title: 'T', models: { writer: { ...price, provider: 'openai' } } });
    const usage: UsageRecord[] = [];
    const adapter = new ModelAdapter({ openai: backend }, () => book, (u) => usage.push(u));
    await expect(adapter.completeText(request)).rejects.toThrow('incomplete');
    expect(usage).toMatchObject([{ ok: false, cost_usd: .022 }]);
  });

  it('retains the hold when a metered endpoint omits usage', async () => {
    const book = Book.parse({ title: 'T', models: { writer: compatible } });
    const missing: Backend = { provider: compatible.provider, async call() {
      return { text: last, inputTokens: 0, outputTokens: 0, model: 'writer' };
    } };
    const adapter = new ModelAdapter({ 'openai-compatible': missing }, () => book);
    const holds: number[] = [];
    expect(await adapter.withBudget(1, () => adapter.completeText(request), (delta) => holds.push(delta))).toBe(last);
    expect(holds).toHaveLength(1);
    expect(holds[0]).toBeGreaterThan(0);
  });
});
