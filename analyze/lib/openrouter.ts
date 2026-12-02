// OpenRouter chat calls that must return JSON matching a schema.
// Every answer is validated with zod before the caller sees it; the real cost of each call is tracked.
// `chat` below is the one place that talks to OpenRouter: the key, the retries, what a failure is blamed on, and the cost of each answered call.
// `callJson` is a call that must answer with JSON of a given shape; other kinds of call (a turn with tools) use `chat` with their own way
// of reading the answer.
import 'dotenv/config';
import { z } from 'zod';
import { isAnswerError, LlmError } from './llm-error';
import { routeFor } from './routing';

// A worker that calls the model cannot work without OPENROUTER_API_KEY. It says so once and waits, until the service is stopped; the key is
// read from the environment at start, so a new key needs the service recreated anyway. Without this the worker failed every 30 seconds
// for ever, each time with the same line, and nothing was counted against any item.
export async function waitWithoutKey(
  worker: string,
  env: Record<string, string | undefined> = process.env,
): Promise<void> {
  if (env.OPENROUTER_API_KEY?.trim()) return;
  console.log(
    `${worker}: OPENROUTER_API_KEY is not set, so there is nothing it can do. Put the key in .env and recreate the service. Waiting.`,
  );
  const stop = () => process.exit(0);
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
  await new Promise<never>(() => {
    setInterval(() => {}, 60 * 60_000); // keeps the process alive
  });
}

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

// ── A turn with tools ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
// One model turn in a conversation where the model may call tools (docs/designs/deep-research.md). The caller runs the tools it asks for,
// appends the results as 'tool' messages, and calls again until the model answers in words. This function does one turn and nothing else:
// the loop, the limits and the money are the caller's.

export interface ToolSpec {
  name: string;
  description: string;
  parameters: z.ZodType; // the arguments the model must give; sent as JSON schema
}

// What the model asked for. `arguments` is the text the model wrote, not parsed: it may not be valid JSON, and what to do then (tell the
// model, so it tries again) is the caller's decision.
export interface ToolCall {
  id: string;
  name: string;
  arguments: string;
}

export type ChatMessage =
  | { role: 'system' | 'user'; content: string }
  | { role: 'assistant'; content: string | null; tool_calls?: ToolCall[] }
  | { role: 'tool'; tool_call_id: string; content: string };

export interface ToolTurnOptions {
  model: string;
  messages: ChatMessage[];
  tools: ToolSpec[];
  // 'auto' lets the model answer in words or call tools; 'none' makes it answer in words (the last turn, when the budget is used up): the
  // request then carries no tools.
  toolChoice?: 'auto' | 'none';
  effort?: Effort;
  maxTokens?: number;
  answerTries?: number;
  onUsage?: CallOptions<z.ZodType>['onUsage'];
}

export interface ToolTurn {
  content: string | null;
  toolCalls: ToolCall[];
  // The turn as a message, ready to append to the conversation before the tool results.
  message: Extract<ChatMessage, { role: 'assistant' }>;
}

// OpenRouter's (OpenAI's) wire format for the calls the model made.
const wireCalls = (calls: ToolCall[]) =>
  calls.map((c) => ({ id: c.id, type: 'function', function: { name: c.name, arguments: c.arguments } }));

const wireMessage = (m: ChatMessage) =>
  m.role === 'assistant' && m.tool_calls?.length ? { ...m, tool_calls: wireCalls(m.tool_calls) } : m;

export async function callTools(opts: ToolTurnOptions): Promise<ToolTurn> {
  const withTools = opts.toolChoice !== 'none';
  return chat({
    body: {
      model: opts.model,
      messages: opts.messages.map(wireMessage),
      // 'none' sends no tools at all, not `tool_choice: "none"`: a real run found that the hosts pinned for DeepSeek answer
      // 404 "No endpoints found that support the provided 'tool_choice' value". Without tools the model can only answer in words.
      tools: withTools
        ? opts.tools.map((t) => ({
            type: 'function',
            function: { name: t.name, description: t.description, parameters: jsonSchemaOf(t.parameters) },
          }))
        : undefined,
      tool_choice: withTools ? 'auto' : undefined,
      reasoning: opts.effort ? { effort: opts.effort } : undefined,
      provider: routeFor(opts.model),
      max_tokens: opts.maxTokens,
    },
    answerTries: opts.answerTries,
    onUsage: opts.onUsage,
    read: (data) => {
      const message = data.choices?.[0]?.message;
      const raw = Array.isArray(message?.tool_calls) ? (message.tool_calls as unknown[]) : [];
      const toolCalls: ToolCall[] = [];
      for (const c of raw) {
        const call = c as { id?: unknown; function?: { name?: unknown; arguments?: unknown } };
        if (typeof call.id !== 'string' || typeof call.function?.name !== 'string')
          throw new LlmError('OpenRouter returned a tool call without an id or a name', 'answer');
        // A model that calls a tool with no arguments may send an empty string or leave it out.
        const args = typeof call.function.arguments === 'string' ? call.function.arguments : '';
        toolCalls.push({ id: call.id, name: call.function.name, arguments: args || '{}' });
      }
      const content = message?.content?.trim() ? message.content : null;
      if (!content && !toolCalls.length)
        throw new LlmError('OpenRouter returned no content and no tool calls', 'answer');
      return {
        content,
        toolCalls,
        message: { role: 'assistant', content, ...(toolCalls.length ? { tool_calls: toolCalls } : {}) },
      };
    },
  });
}
