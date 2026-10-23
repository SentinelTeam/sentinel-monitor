// OpenRouter embeddings: a list of texts in, one vector each out, with the real cost of the call reported to the caller.
// Fails like analyze/lib/openrouter.ts does, with the same two kinds (llm-error.ts): the service failing or refusing us is the provider's
// (nothing is blamed on the item), an answer we cannot use is the answer's.
import 'dotenv/config';
import { LlmError } from './llm-error';
import { spend } from './openrouter';

const ENDPOINT = 'https://openrouter.ai/api/v1/embeddings';
const MAX_ATTEMPTS = 3;

export interface EmbedOptions {
  model: string;
  // Keep only the first `dimensions` numbers of each vector and make it unit length again. text-embedding-3 is trained so that a prefix
  // of the vector still works as a vector; a smaller one is faster to scan and smaller to store.
  dimensions: number;
  onUsage?: (usage: { costUsd: number; inputTokens: number; outputTokens: number }) => void | Promise<void>;
  retryMs?: number; // wait before a second try; tests set it to 0
}

// The first `dims` numbers of `v`, scaled to length 1. A vector of length 0 stays all zeros.
export function cutAndNormalize(v: number[], dims: number): number[] {
  const cut = v.slice(0, dims);
  const norm = Math.sqrt(cut.reduce((s, x) => s + x * x, 0));
  return norm === 0 ? cut : cut.map((x) => x / norm);
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export async function embedTexts(texts: string[], opts: EmbedOptions): Promise<number[][]> {
  if (texts.length === 0) return [];
  const key = process.env.OPENROUTER_API_KEY;
  if (!key) throw new Error('OPENROUTER_API_KEY is not set (see .env.example)');

  let lastError: unknown;
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    try {
      const res = await fetch(ENDPOINT, {
        method: 'POST',
        headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', 'X-Title': 'sentinel-monitor' },
        body: JSON.stringify({ model: opts.model, input: texts }),
        signal: AbortSignal.timeout(120_000),
      });
      if (res.status === 429 || res.status >= 500)
        throw new LlmError(`OpenRouter ${res.status}: ${(await res.text()).slice(0, 200)}`, 'provider');
      if (!res.ok) {
        const kind = [401, 402, 403, 404].includes(res.status) ? 'provider' : 'answer';
        throw Object.assign(new LlmError(`OpenRouter ${res.status}: ${(await res.text()).slice(0, 300)}`, kind), {
          fatal: true,
        });
      }

      const data = (await res.json()) as {
        data?: { index: number; embedding: number[] }[];
        usage?: { cost?: number; prompt_tokens?: number };
        error?: { message?: string };
      };
      const costUsd = data.usage?.cost ?? 0;
      const inputTokens = data.usage?.prompt_tokens ?? 0;
      spend.calls++;
      spend.usd += costUsd;
      spend.inputTokens += inputTokens;
      await opts.onUsage?.({ costUsd, inputTokens, outputTokens: 0 });
      if (data.error) throw new LlmError(`OpenRouter error: ${data.error.message}`, 'provider');

      const out: (number[] | undefined)[] = new Array(texts.length).fill(undefined);
      for (const e of data.data ?? []) {
        if (Number.isInteger(e.index) && e.index >= 0 && e.index < texts.length && Array.isArray(e.embedding))
          out[e.index] = e.embedding;
      }
      const vectors = out.map((v) =>
        v && v.length >= opts.dimensions ? cutAndNormalize(v, opts.dimensions) : undefined,
      );
      const missing = vectors.findIndex((v) => v === undefined);
      if (missing >= 0)
        throw new LlmError(`Embeddings: no usable vector for text ${missing} of ${texts.length}`, 'answer');
      return vectors as number[][];
    } catch (e) {
      lastError = e instanceof LlmError ? e : new LlmError((e as Error).message, 'provider');
      if ((e as { fatal?: boolean }).fatal || attempt === MAX_ATTEMPTS) break;
      await sleep((opts.retryMs ?? 2_000) * attempt);
    }
  }
  throw lastError;
}
