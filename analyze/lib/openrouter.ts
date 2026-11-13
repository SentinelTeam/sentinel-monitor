// OpenRouter chat calls that must return JSON matching a schema.
// Every answer is validated with zod before the caller sees it; the real cost of each call is tracked.
// `chat` below is the one place that talks to OpenRouter: the key, the retries, what a failure is blamed on, and the cost of each answered call.
// `callJson` is a call that must answer with JSON of a given shape; other kinds of call (a turn with tools) use `chat` with their own way
// of reading the answer.
import 'dotenv/config';
import { z } from 'zod';
import { isAnswerError, LlmError } from './llm-error';
import { routeFor } from './routing';

const ENDPOINT = 'https://openrouter.ai/api/v1/chat/completions';
const MAX_ATTEMPTS = 3;

export type Effort = 'minimal' | 'low' | 'medium' | 'high';

export interface CallOptions<T extends z.ZodType> {
  model: string;
  system: string;
  user: string;
  schema: T;
  schemaName: string;
  effort?: Effort;
  maxTokens?: number;
  // How many answers that are not usable (not JSON, wrong shape, empty) this call may get before it gives up; default 3. The
  // provider failing (429, 5xx, a timeout) is retried up to 3 times whatever this says. A caller whose items count bad answers
  // itself (the queue: three and the item is `failed`) sets 1, so one bad item is paid for 3 times, not 9.
  answerTries?: number;
  // Called with what each answered call cost, so the caller can record it (analyze/lib/spend.ts).
  onUsage?: (usage: { costUsd: number; inputTokens: number; outputTokens: number }) => void | Promise<void>;
}

// Running total for the whole process, so a run can stop before it overspends.
export const spend = { usd: 0, calls: 0, inputTokens: 0, outputTokens: 0 };

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// Strict JSON schema for structured outputs: every property required, no extra properties.
function jsonSchemaOf(schema: z.ZodType): Record<string, unknown> {
  return z.toJSONSchema(schema, { target: 'draft-7', io: 'output' }) as Record<string, unknown>;
}

// What OpenRouter answers with (the parts we read).
export interface ChatReply {
  choices?: { message?: { content?: string | null; tool_calls?: unknown } }[];
  usage?: { cost?: number; prompt_tokens?: number; completion_tokens?: number };
  error?: { message?: string };
}

export interface ChatRequest<R> {
  // The request body. `usage: { include: true }` is added here, so every call reports its cost.
  body: Record<string, unknown>;
  answerTries?: number;
  onUsage?: CallOptions<z.ZodType>['onUsage'];
  // Reads the answer. Throws an LlmError of kind 'answer' when it is not usable (the call is then asked again, up to answerTries).
  read: (reply: ChatReply) => R;
}

// One call to OpenRouter, with the retries: a provider failure (429, 5xx, no network, a timeout) is tried again up to 3 times and never
// blamed on the caller's item; an answer that cannot be read counts toward answerTries. Every answered call is charged (the `spend`
// total and onUsage), also when its answer turns out unusable.
export async function chat<R>(opts: ChatRequest<R>): Promise<R> {
  const key = process.env.OPENROUTER_API_KEY;
  if (!key) throw new Error('OPENROUTER_API_KEY is not set (see .env.example)');

  const body = { ...opts.body, usage: { include: true } }; // OpenRouter returns the call's cost in usage.cost

  let lastError: unknown;
  let badAnswers = 0;
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    try {
      const res = await fetch(ENDPOINT, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${key}`,
          'Content-Type': 'application/json',
          'X-Title': 'sentinel-monitor',
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(180_000),
      });
      if (res.status === 429 || res.status >= 500)
        throw new LlmError(`OpenRouter ${res.status}: ${(await res.text()).slice(0, 200)}`, 'provider');
      if (!res.ok) {
        // 401/402/403/404: our key, our credit or the model name, not the item. Other 4xx: the request itself.
        const kind = [401, 402, 403, 404].includes(res.status) ? 'provider' : 'answer';
        throw Object.assign(new LlmError(`OpenRouter ${res.status}: ${(await res.text()).slice(0, 300)}`, kind), {
          fatal: true,
        });
      }

      const data = (await res.json()) as ChatReply;
      spend.calls++;
      spend.usd += data.usage?.cost ?? 0;
      spend.inputTokens += data.usage?.prompt_tokens ?? 0;
      spend.outputTokens += data.usage?.completion_tokens ?? 0;
      await opts.onUsage?.({
        costUsd: data.usage?.cost ?? 0,
        inputTokens: data.usage?.prompt_tokens ?? 0,
        outputTokens: data.usage?.completion_tokens ?? 0,
      });
      if (data.error) throw new LlmError(`OpenRouter error: ${data.error.message}`, 'provider');

      return opts.read(data);
    } catch (e) {
      // fetch() itself failing (no network, timeout) is the provider's, not the item's.
      lastError = e instanceof LlmError ? e : new LlmError((e as Error).message, 'provider');
      if (isAnswerError(lastError)) badAnswers++;
      if (
        (e as { fatal?: boolean }).fatal ||
        attempt === MAX_ATTEMPTS ||
        badAnswers >= (opts.answerTries ?? MAX_ATTEMPTS)
      )
        break;
      await sleep(2_000 * attempt);
    }
  }
  throw lastError;
}

export async function callJson<T extends z.ZodType>(opts: CallOptions<T>): Promise<z.infer<T>> {
  return chat({
    body: {
      model: opts.model,
      messages: [
        { role: 'system', content: opts.system },
        { role: 'user', content: opts.user },
      ],
      response_format: {
        type: 'json_schema',
        json_schema: { name: opts.schemaName, strict: true, schema: jsonSchemaOf(opts.schema) },
      },
      reasoning: opts.effort ? { effort: opts.effort } : undefined,
      provider: routeFor(opts.model), // which hosts may answer: analyze/lib/routing.ts
      max_tokens: opts.maxTokens,
    },
    answerTries: opts.answerTries,
    onUsage: opts.onUsage,
    read: (data) => {
      const content = data.choices?.[0]?.message?.content;
      if (!content) throw new LlmError('OpenRouter returned no content', 'answer');
      let json: unknown;
      try {
        json = JSON.parse(content);
      } catch {
        throw new LlmError(`Answer for ${opts.schemaName} is not JSON`, 'answer');
      }
      const parsed = opts.schema.safeParse(json);
      if (!parsed.success)
        throw new LlmError(`Answer did not match ${opts.schemaName}: ${parsed.error.message.slice(0, 300)}`, 'answer');
      return parsed.data;
    },
  });
}
