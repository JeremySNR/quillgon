import { z, type ZodType } from 'zod';
import { AsyncLocalStorage } from 'node:async_hooks';
import { modelForTier, type Book, type ModelConfig, type ModelTier } from '@quillgon/core';
import type { Backend, Message, RawRequest, RawResponse, UsageRecord } from './types.js';
import { BackendError, OutputLimitError, RefusalError, SchemaFailure } from './types.js';
import { stripInventedNulls } from './schema.js';
import { undashAll } from './dashes.js';

type Effort = NonNullable<ModelConfig['effort']>;
type Timing = Pick<UsageRecord, 'ms' | 'effort' | 'lowered_from'>;

/** Settle editorial budgets and log usage at the same rates. Keep explicit
 * prices, including zero, when opening an existing book. */
function cachePrices(config: ModelConfig) {
  const input = config.price_in ?? 0;
  const sol = config.provider === 'openai' && /^gpt-6\.1-sol(?:-\d{4}-\d\d-\d\d)?$/.test(config.model);
  return {
    read: config.price_cache_read ?? input * (sol ? 0.05 : 0.1),
    write: config.price_cache_write ?? input * 1.25,
  };
}

export interface CompleteOptions<T> {
  agent: string;
  tier: ModelTier;
  system: string;
  messages: Message[];
  schema: ZodType<T>;
  schemaName: string;
  /** Screenplays use long dashes for interrupted speech and slug lines. */
  preservePunctuation?: boolean;
  maxTokens?: number;
  scene?: string;
  /** Reasoning effort for this call, overriding the tier's (only for models that take one). */
  effort?: Effort;
}

export interface TextOptions {
  agent: string;
  tier: ModelTier;
  system: string;
  messages: Message[];
  maxTokens?: number;
  scene?: string;
  effort?: Effort;
  /** Called with each piece of text as it arrives (backends that stream). */
  onText?: (delta: string) => void;
  /** Called when a failed attempt is retried: the text so far is void and starts again. */
  onRestart?: () => void;
  /** Use the book's model for this slot, when it names one, instead of the tier's. */
  slot?: 'writer';
}

/** Pull the first JSON value out of model text (tolerates code fences and preamble). */
export function extractJson(text: string): unknown {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const body = (fenced ? fenced[1] : text).trim();
  try {
    return JSON.parse(body);
  } catch {
    const start = body.search(/[[{]/);
    if (start < 0) throw new Error('no JSON found in model output');
    const open = body[start];
    const close = open === '{' ? '}' : ']';
    let depth = 0;
    let inStr = false;
    for (let i = start; i < body.length; i++) {
      const ch = body[i];
      if (inStr) {
        if (ch === '\\') i++;
        else if (ch === '"') inStr = false;
        continue;
      }
      if (ch === '"') inStr = true;
      else if (ch === open) depth++;
      else if (ch === close && --depth === 0) return JSON.parse(body.slice(start, i + 1));
    }
    throw new Error('unterminated JSON in model output');
  }
}

export function formatZodError(e: z.ZodError): string {
  return e.issues
    .slice(0, 12)
    .map((i) => `- ${i.path.map(String).join('.') || '(root)'}: ${i.message}`)
    .join('\n');
}

/** One step down, for a call whose reasoning used up its output limit. */
const LOWER_EFFORT: Partial<Record<NonNullable<ModelConfig['effort']>, ModelConfig['effort']>> = { max: 'xhigh', xhigh: 'high', high: 'medium', medium: 'low' };

const TRANSIENT_STATUS = new Set([408, 409, 425, 429, 500, 502, 503, 504, 529]);
const TRANSIENT_CODES = new Set(['ECONNRESET', 'ECONNREFUSED', 'ETIMEDOUT', 'EPIPE', 'EAI_AGAIN', 'UND_ERR_SOCKET', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT']);

/**
 * Worth retrying? Rate limits, overload, server errors and dropped connections are; a
 * refusal, a bad request, a missing key or an exhausted quota are not.
 */
export function isTransient(e: unknown): boolean {
  if (e instanceof RefusalError || e instanceof SchemaFailure) return false;
  if (e instanceof BackendError) return e.transient;
  const err = e as { status?: number; code?: string; name?: string; cause?: { code?: string } };
  if (typeof err?.status === 'number') return TRANSIENT_STATUS.has(err.status) || err.status >= 500;
  if (err?.name === 'APIConnectionError' || err?.name === 'APIConnectionTimeoutError') return true;
  const code = err?.code ?? err?.cause?.code;
  return !!code && TRANSIENT_CODES.has(code);
}

function retryAfterMs(e: unknown): number | undefined {
  if (e instanceof BackendError) return e.retryAfterMs;
  const h = (e as { headers?: unknown })?.headers;
  const raw = h && typeof (h as Headers).get === 'function' ? (h as Headers).get('retry-after') : (h as Record<string, string> | undefined)?.['retry-after'];
  const secs = raw ? Number(raw) : NaN;
  return Number.isFinite(secs) ? secs * 1000 : undefined;
}

export interface AdapterOptions {
  /** Extra attempts after a transient failure (the provider SDKs already retry twice). */
  networkRetries?: number;
  /** First backoff delay; doubles each time, with jitter, capped at a minute. */
  backoffMs?: number;
  sleep?: (ms: number) => Promise<void>;
}

/**
 * The one adapter the agents use: complete(messages, schema, options) -> parsed object.
 * Validates with Zod; on failure re-prompts with the validation error (max 2 retries).
 * Retries transient backend failures with backoff. Logs model, tokens and cost for every
 * call, failed ones included, so the cost report counts what was actually spent.
 */
export class ModelAdapter {
  private readonly budget = new AsyncLocalStorage<{ remaining: number; reserve?: (delta: number) => void }[]>();

  withBudget<T>(limit: number, work: () => Promise<T>, reserve?: (delta: number) => void): Promise<T> {
    if (!Number.isFinite(limit) || limit <= 0) throw new Error('No editorial budget remaining');
    // A trial inside a metered writing run spends both allowances. It must
    // never replace the outer limit, including during a retry or fan-out.
    return this.budget.run([...(this.budget.getStore() ?? []), { remaining: limit, reserve }], work);
  }

  /** Reserve each attempt before dispatch, including parallel calls and retries.
   * Use input bytes as a conservative allowance. An uncertain failure keeps its hold. */
  private async attempt(backend: Backend, req: RawRequest) {
    const budget = this.budget.getStore();
    const config = req.config;
    if (!budget || config.provider === 'codex' || config.provider === 'offline') return backend.call(req);
    const { price_in: input, price_out: output } = config;
    if (input == null || output == null || input < 0 || output < 0) throw new Error('Set the model prices before using an editorial budget');
    const { read, write } = cachePrices(config);
    if (read < 0 || write < 0) throw new Error('Cache prices cannot be negative');
    const bytes = Buffer.byteLength(JSON.stringify(req)) + 1024;
    const hold = (bytes * Math.max(input, read, config.provider === 'anthropic' ? write : 0) + req.maxTokens * output) / 1e6;
    if (budget.some((b) => hold > b.remaining)) throw new Error('The next request could exceed the editorial budget. The manuscript is unchanged.');
    // A persistent reservation may fail (another job, read-only disk).
    // Undo the holds already made before dispatching anything.
    const held: typeof budget = [];
    try {
      for (const b of budget) {
        b.reserve?.(hold);
        b.remaining -= hold;
        held.push(b);
      }
    } catch (error) {
      for (const b of held.reverse()) {
        b.remaining += hold;
        b.reserve?.(-hold);
      }
      throw error;
    }
    const settle = (res: Pick<RawResponse, 'inputTokens' | 'outputTokens' | 'cacheReadTokens' | 'cacheWriteTokens'>) => {
      // Keep the reservation when a provider omitted its usage or sent
      // impossible counts. A response with missing usage is not a free call.
      if (![res.inputTokens, res.outputTokens, res.cacheReadTokens ?? 0, res.cacheWriteTokens ?? 0]
        .every((n) => Number.isSafeInteger(n) && n >= 0) || !res.outputTokens ||
        !(res.inputTokens || res.cacheReadTokens || res.cacheWriteTokens)) return;
      const actual = (res.inputTokens * input + res.outputTokens * output + (res.cacheReadTokens ?? 0) * read + (res.cacheWriteTokens ?? 0) * write) / 1e6;
      for (const b of budget) {
        b.reserve?.(actual - hold);
        b.remaining += hold - actual;
      }
    };
    try {
      const answer = await backend.call({ ...req, metered: true });
      settle(answer);
      return answer;
    } catch (e) {
      if (e instanceof OutputLimitError) settle(e.usage);
      throw e;
    }
  }

  private retries: number;
  private backoff: number;
  private sleep: (ms: number) => Promise<void>;

  constructor(
    private backends: Record<string, Backend>,
    private book: () => Book,
    private onUsage: (u: UsageRecord) => void = () => undefined,
    opts: AdapterOptions = {},
  ) {
    this.retries = opts.networkRetries ?? 2;
    this.backoff = opts.backoffMs ?? 2000;
    this.sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  }

  private async call(backend: Backend, req: RawRequest, onRetry?: () => void): Promise<RawResponse> {
    for (let n = 0; ; n++) {
      try {
        return await this.attempt(backend, req);
      } catch (e) {
        if (n >= this.retries || !isTransient(e)) throw e;
        onRetry?.();
        const base = Math.min(60_000, this.backoff * 4 ** n);
        await this.sleep(Math.min(120_000, retryAfterMs(e) ?? base * (0.75 + Math.random() * 0.5)));
      }
    }
  }

  /**
   * The model for a call: the tier's, unless the book names a model for this slot
   * (`models.writer`: a fiction-tuned or open-weight model for scene drafts), with the
   * call's own reasoning effort on top.
   */
  configFor(tier: ModelTier, effort?: Effort, slot?: 'writer'): ModelConfig {
    const models = this.book().models;
    const own = slot && models[slot];
    // A slot model replaces the tier's whole config: another provider's effort or prices must not leak in.
    const base = own ?? modelForTier(models, tier);
    return { ...base, ...(effort && !own ? { effort } : {}) } as ModelConfig;
  }

  /**
   * Free text, no schema: for prose. Asking for a format in the same call costs writing
   * quality, so the scene is written as plain text and anything structured is read from it
   * afterwards. Streams when the backend can.
   */
  async completeText(opts: TextOptions): Promise<string> {
    const config = this.configFor(opts.tier, opts.effort, opts.slot);
    const backend = this.backends[config.provider];
    if (!backend) throw new Error(`no backend for provider "${config.provider}"`);
    const started = Date.now();
    let result: Omit<RawResponse, 'text'> | null = null;
    const log = (res: typeof result, error?: string) =>
      this.log({ agent: opts.agent, tier: opts.tier, scene: opts.scene }, config, res?.model ?? config.model, res?.inputTokens ?? 0, res?.outputTokens ?? 0, 1, !error, res?.cacheWriteTokens ?? 0, res?.cacheReadTokens ?? 0, error, { ms: Date.now() - started, ...(config.effort ? { effort: config.effort } : {}) });
    try {
      // A retry after a dropped stream starts the text again, so the listener is told to start over.
      const res = await this.call(backend, { config, system: opts.system, messages: opts.messages, schemaName: opts.agent, maxTokens: opts.maxTokens ?? 32000, onText: opts.onText }, opts.onRestart);
      result = res;
      if (res.incomplete) throw new BackendError(res.incomplete, false);
      if (!res.text.trim()) throw new BackendError(`${opts.agent}: the model returned no text`, false);
      log(res);
      return res.text;
    } catch (e) {
      log(e instanceof OutputLimitError ? e.usage : result, (e as Error).message);
      throw e;
    }
  }

  async complete<T>(opts: CompleteOptions<T>): Promise<T> {
    const base = this.configFor(opts.tier);
    // Only models that already take an effort get a different one.
    let config = { ...base, ...(opts.effort && base.effort ? { effort: opts.effort } : {}) };
    const backend = this.backends[config.provider];
    if (!backend) throw new Error(`no backend for provider "${config.provider}"`);
    const jsonSchema = z.toJSONSchema(opts.schema, { io: 'input', unrepresentable: 'any' }) as Record<string, unknown>;
    const system = `${opts.system}\n\n## Output\nRespond with a single JSON object and nothing else. It must validate against this JSON Schema:\n\n${JSON.stringify(jsonSchema)}`;
    const messages = [...opts.messages];
    let lastError = '';
    let lastText = '';
    let inTok = 0;
    let outTok = 0;
    let cacheW = 0;
    let cacheR = 0;
    let model = config.model;
    let attempt = 0;
    const started = Date.now();
    const startEffort = config.effort;
    const timing = () => ({ ms: Date.now() - started, ...(config.effort ? { effort: config.effort } : {}), ...(config.effort !== startEffort && startEffort ? { lowered_from: startEffort } : {}) });
    try {
      for (attempt = 1; attempt <= 3; attempt++) {
        let res: RawResponse;
        try {
          res = await this.call(backend, { config, system, messages, jsonSchema, schemaName: opts.schemaName, maxTokens: opts.maxTokens ?? 32000 });
        } catch (e) {
          if (!(e instanceof OutputLimitError)) throw e;
          // Billed even though it failed. Reasoning shares the output limit, so the same
          // request at a lower effort leaves more room for the answer.
          inTok += e.usage.inputTokens;
          outTok += e.usage.outputTokens;
          cacheR += e.usage.cacheReadTokens;
          model = e.usage.model || model;
          const lower = config.effort && LOWER_EFFORT[config.effort];
          if (!lower) throw e;
          config = { ...config, effort: lower };
          attempt--;
          continue;
        }
        inTok += res.inputTokens;
        outTok += res.outputTokens;
        cacheW += res.cacheWriteTokens ?? 0;
        cacheR += res.cacheReadTokens ?? 0;
        model = res.model;
        if (res.incomplete) throw new BackendError(res.incomplete, false);
        lastText = res.text;
        let parsed: unknown;
        try {
          parsed = stripInventedNulls(extractJson(res.text), jsonSchema);
        } catch (e) {
          lastError = (e as Error).message;
          messages.push({ role: 'assistant', content: res.text }, { role: 'user', content: `That was not valid JSON (${lastError}). Reply again with only the JSON object.` });
          continue;
        }
        const r = opts.schema.safeParse(parsed);
        if (r.success) {
          this.log(opts, config, model, inTok, outTok, attempt, true, cacheW, cacheR, undefined, timing());
          return opts.preservePunctuation ? r.data : undashAll(r.data);
        }
        lastError = formatZodError(r.error);
        messages.push(
          { role: 'assistant', content: res.text },
          { role: 'user', content: `Your JSON did not validate:\n${lastError}\n\nReply again with the corrected JSON object only. Change nothing else.` },
        );
      }
    } catch (e) {
      // A backend failure part-way (after earlier attempts were billed) is still logged.
      this.log(opts, config, model, inTok, outTok, Math.max(attempt, 1), false, cacheW, cacheR, (e as Error).message, timing());
      throw e;
    }
    this.log(opts, config, model, inTok, outTok, 3, false, cacheW, cacheR, lastError, timing());
    throw new SchemaFailure(opts.agent, 3, lastError, lastText);
  }

  private log(opts: { agent: string; tier: ModelTier; scene?: string }, config: ModelConfig, model: string, inTok: number, outTok: number, attempts: number, ok: boolean, cacheW = 0, cacheR = 0, error?: string, timing: Timing = {}) {
    const pin = config.price_in ?? 0;
    const { read, write } = cachePrices(config);
    // Subscription use has no per-token API charge; quota use is still logged.
    const cost = config.provider === 'codex' ? 0 : (inTok * pin + cacheW * write + cacheR * read + outTok * (config.price_out ?? 0)) / 1e6;
    this.onUsage({
      ts: new Date().toISOString(),
      agent: opts.agent,
      scene: opts.scene,
      tier: opts.tier,
      provider: config.provider,
      model,
      input_tokens: inTok,
      output_tokens: outTok,
      ...(cacheW || cacheR ? { cache_write_tokens: cacheW, cache_read_tokens: cacheR } : {}),
      cost_usd: Math.round(cost * 1e6) / 1e6,
      attempts,
      ok,
      ...(error ? { error: error.slice(0, 500) } : {}),
      ...timing,
    });
  }
}
