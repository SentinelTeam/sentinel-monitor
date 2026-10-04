// OpenRouter chat calls that must return JSON matching a schema.
// Every answer is validated with zod before the caller sees it; the real cost of each call is tracked.
import 'dotenv/config';
import { z } from 'zod';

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
}

// Running total for the whole process, so a run can stop before it overspends.
export const spend = { usd: 0, calls: 0, inputTokens: 0, outputTokens: 0 };

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// Strict JSON schema for structured outputs: every property required, no extra properties.
function jsonSchemaOf(schema: z.ZodType): Record<string, unknown> {
  return z.toJSONSchema(schema, { target: 'draft-7', io: 'output' }) as Record<string, unknown>;
}

export async function callJson<T extends z.ZodType>(opts: CallOptions<T>): Promise<z.infer<T>> {
  const key = process.env.OPENROUTER_API_KEY;
  if (!key) throw new Error('OPENROUTER_API_KEY is not set (see .env.example)');

  const body = {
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
    max_tokens: opts.maxTokens,
    usage: { include: true }, // OpenRouter returns the call's cost in usage.cost
  };

  let lastError: unknown;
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
      if (res.status === 429 || res.status >= 500) throw new Error(`OpenRouter ${res.status}: ${(await res.text()).slice(0, 200)}`);
      if (!res.ok) throw Object.assign(new Error(`OpenRouter ${res.status}: ${(await res.text()).slice(0, 300)}`), { fatal: true });

      const data = (await res.json()) as {
        choices?: { message?: { content?: string } }[];
        usage?: { cost?: number; prompt_tokens?: number; completion_tokens?: number };
        error?: { message?: string };
      };
      spend.calls++;
      spend.usd += data.usage?.cost ?? 0;
      spend.inputTokens += data.usage?.prompt_tokens ?? 0;
      spend.outputTokens += data.usage?.completion_tokens ?? 0;
      if (data.error) throw new Error(`OpenRouter error: ${data.error.message}`);

      const content = data.choices?.[0]?.message?.content;
      if (!content) throw new Error('OpenRouter returned no content');
      const parsed = opts.schema.safeParse(JSON.parse(content));
      if (!parsed.success) throw new Error(`Answer did not match ${opts.schemaName}: ${parsed.error.message.slice(0, 300)}`);
      return parsed.data;
    } catch (e) {
      lastError = e;
      if ((e as { fatal?: boolean }).fatal || attempt === MAX_ATTEMPTS) break;
      await sleep(2_000 * attempt);
    }
  }
  throw lastError;
}
