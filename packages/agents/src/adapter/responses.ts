import OpenAI from 'openai';
import type { Backend, RawRequest, RawResponse } from './types.js';
import { BackendError, OutputLimitError, RefusalError } from './types.js';
import { nativeSchema } from './schema.js';

/**
 * How long a stream may go silent before it counts as stalled. Hidden reasoning sends no
 * events, so this allows the whole output budget at a slow 40 tokens a second, and never
 * less than ten minutes.
 */
export function idleLimitMs(maxTokens: number): number {
  return Math.max(10 * 60_000, maxTokens * 25);
}

/** The SDK may surface an account error before the stream opens, during
 * iteration (without an HTTP status), or on the final response. Never pass
 * echoed credentials to the project log. Retrying these errors cannot help. */
function accountIssue(error: unknown): BackendError | undefined {
  const e = error as { code?: string; type?: string; status?: number; error?: { code?: string; type?: string } } | undefined;
  const code = e?.code ?? e?.error?.code;
  if (code === 'credit_balance_exhausted')
    return new BackendError('OpenAI reports no credits remaining. Check Billing → Credit grants for this project’s API organisation. Eligible ChatGPT subscribers can claim API credits in Settings → Billing. Once the balance is available, resume with the same key.', false);
  if (code === 'insufficient_quota' || e?.type === 'insufficient_quota' || e?.error?.type === 'insufficient_quota' || code === 'billing_hard_limit_reached')
    return new BackendError('OpenAI reports insufficient API quota. Check the project’s balance and spending limit at platform.openai.com before resuming.', false);
  if (code === 'insufficient_permissions')
    return new BackendError('OpenAI denied permission to generate text. Check the API project, Responses write permissions and model access.', false);
  if (code === 'invalid_api_key' || e?.status === 401)
    return new BackendError('OpenAI did not accept this API key. Check the complete secret and project in Settings → AI and cost → API key.', false);
}

/** OpenAI's native Responses API; the compatible Chat Completions adapter is separate. */
export class OpenAIBackend implements Backend {
  readonly provider = 'openai';
  /** One client per key and endpoint, so connections are reused across calls. */
  private clients = new Map<string, OpenAI>();

  async call(req: RawRequest): Promise<RawResponse> {
    const variable = req.config.api_key_env || 'OPENAI_API_KEY';
    const apiKey = process.env[variable];
    if (!apiKey) throw new Error(`No OpenAI API key yet. Paste one in Settings → AI and cost → API key, or choose Codex subscription there.`);
    const baseURL = req.config.base_url || process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1';
    const key = `${baseURL}|${variable}|${apiKey.length}:${apiKey.slice(-6)}|${!!req.metered}`;
    let client = this.clients.get(key);
    if (!client) this.clients.set(key, (client = new OpenAI({ apiKey, baseURL, ...(req.metered && { maxRetries: 0 }) })));
    // Keep exact scene counts and passage bounds on the wire where supported.
    // The portable subset is still needed for fine-tuned and custom endpoints.
    const filmBounds = req.schemaName.includes('.film-') && !req.config.model.startsWith('ft:') &&
      baseURL.replace(/\/$/, '') === 'https://api.openai.com/v1';
    const schema = req.jsonSchema ? nativeSchema(req.jsonSchema, filmBounds ? 'responses' : 'nullable') : undefined;
    let response;
    try {
      response = await client.responses.create({
        model: req.config.model,
        instructions: req.system,
        input: req.messages,
        max_output_tokens: req.maxTokens,
        ...(req.config.effort ? { reasoning: { effort: req.config.effort } } : {}),
        store: false,
        // No format at all for prose: the model writes free text.
        ...(req.jsonSchema ? { text: { format: schema ? { type: 'json_schema' as const, name: req.schemaName.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64), strict: true, schema } : { type: 'json_object' as const } } } : {}),
        stream: true,
      });
    } catch (e) {
      throw accountIssue(e) ?? e;
    }
    let final: OpenAI.Responses.Response | undefined;
    // A stream that stops sending would otherwise wait forever: abort it, and let the
    // adapter retry it like a dropped connection.
    const idle = idleLimitMs(req.maxTokens);
    let stalled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const arm = () => {
      clearTimeout(timer);
      timer = setTimeout(() => ((stalled = true), response.controller?.abort()), idle);
    };
    try {
      arm();
      for await (const event of response) {
        arm();
        if (event.type === 'response.output_text.delta' && req.onText) req.onText(event.delta);
        if (event.type === 'response.completed' || event.type === 'response.incomplete' || event.type === 'response.failed') final = event.response;
        // A failure mid-stream is not retried by the SDK; the adapter retries it.
        if (event.type === 'error') throw accountIssue(event) ?? new BackendError(`OpenAI: ${event.message}`, true);
      }
    } catch (e) {
      if (stalled) throw new BackendError(`OpenAI sent nothing for ${Math.round(idle / 60_000)} minutes; the connection stalled.`, true);
      throw accountIssue(e) ?? e;
    } finally {
      clearTimeout(timer);
    }
    if (!final) throw new BackendError('OpenAI response ended before completion.', true);
    for (const item of final.output) {
      if (item.type !== 'message') continue;
      for (const content of item.content) if (content.type === 'refusal') throw new RefusalError(null, content.refusal);
    }
    const text = final.output.filter((item) => item.type === 'message').flatMap((item) => item.content).filter((content) => content.type === 'output_text').map((content) => content.text).join('');
    const cached = final.usage?.input_tokens_details?.cached_tokens ?? 0;
    const usage = { inputTokens: (final.usage?.input_tokens ?? 0) - cached, cacheReadTokens: cached, outputTokens: final.usage?.output_tokens ?? 0, model: final.model };
    if (final.status === 'incomplete') {
      const reason = final.incomplete_details?.reason ?? 'unknown reason';
      if (reason === 'max_output_tokens') {
        const visible = text.trim().length > 0;
        throw new OutputLimitError(
          visible
            ? 'OpenAI response incomplete (max_output_tokens): the answer was longer than the output limit allows'
            : 'OpenAI response incomplete (max_output_tokens): the model spent the whole output limit thinking and wrote no answer',
          visible,
          usage,
        );
      }
      throw new BackendError(`OpenAI response incomplete (${reason})`, false);
    }
    if (final.status !== 'completed') throw accountIssue(final.error) ?? new BackendError(`OpenAI response ${final.status}: ${final.error?.message ?? 'try again'}`, final.status === 'failed');
    return { text, ...usage };
  }
}
