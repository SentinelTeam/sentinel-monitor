// Experiment, arm B: the same novelty score as arm A, with text-embedding-3-small vectors instead of word overlap.
// Reads the real database in a READ ONLY transaction; SENDS the title and summary of every kept item (up to 900 characters) to
// OpenRouter, which routes them to OpenAI (about 5 million tokens, $0.02 per million). Vectors are cached in --cache, so a second run
// costs nothing. Writes one markdown file to read by hand.
// Run: DB_POOL_MAX=1 pnpm tsx analyze/experiments/novelty-embeddings.ts --out <file.md> --cache <file.json> [--days 7] [--min-importance 8] [--top 40]
// The vectors are cut to their first 512 numbers and normalized again (text-embedding-3 is trained for that), to keep the scan fast.
import 'dotenv/config';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { arg, loadDocs, writeReport, type Neighbors } from './novelty-common';

const OUT = arg('out', '');
const CACHE = arg('cache', '');
if (!OUT || !CACHE) throw new Error('--out <file.md> and --cache <file.json> are required');
const MODEL = 'openai/text-embedding-3-small';
const DIM = 512;
const BATCH = 100;
const CONCURRENCY = 4;
const MAX_USD = 1; // refuse to start if the estimate is above this
const PRICE_PER_TOKEN = 0.02 / 1_000_000;

const docs = await loadDocs();
const N = docs.length;

// cache: id -> 512 numbers
const cache: Record<string, number[]> = existsSync(CACHE) ? JSON.parse(readFileSync(CACHE, 'utf8')) : {};
const todo = docs.filter((d) => !cache[String(d.id)]);
const text = (t: string) => (t.length > 900 ? t.slice(0, 900) : t);
const estTokens = todo.reduce((s, d) => s + Math.ceil(text(d.text).length / 3.5), 0);
console.log(
  `${N} items, ${todo.length} to embed, about ${estTokens} tokens, about $${(estTokens * PRICE_PER_TOKEN).toFixed(3)}`,
);
if (estTokens * PRICE_PER_TOKEN > MAX_USD) throw new Error(`estimate above $${MAX_USD}; raise MAX_USD on purpose`);

const key = process.env.OPENROUTER_API_KEY;
if (todo.length && !key) throw new Error('OPENROUTER_API_KEY is not set');

let spent = 0;
async function embed(batch: typeof docs): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch('https://openrouter.ai/api/v1/embeddings', {
        method: 'POST',
        headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: MODEL, input: batch.map((d) => text(d.text)) }),
        signal: AbortSignal.timeout(120_000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
      const body = (await res.json()) as {
        data: Array<{ index: number; embedding: number[] }>;
        usage?: { cost?: number };
      };
      spent += body.usage?.cost ?? 0;
      for (const e of body.data) {
        const d = batch[e.index];
        if (!d) continue;
        const v = e.embedding.slice(0, DIM);
        const norm = Math.sqrt(v.reduce((s, x) => s + x * x, 0)) || 1;
        cache[String(d.id)] = v.map((x) => x / norm);
      }
      return;
    } catch (e) {
      if (attempt >= 3) throw e;
      await new Promise((r) => setTimeout(r, 2000 * attempt));
    }
  }
}

const batches: Array<typeof docs> = [];
for (let i = 0; i < todo.length; i += BATCH) batches.push(todo.slice(i, i + BATCH));
let next = 0;
let done = 0;
await Promise.all(
  Array.from({ length: CONCURRENCY }, async () => {
    while (next < batches.length) {
      const b = batches[next++] as typeof docs;
      await embed(b);
      if (++done % 20 === 0) {
        console.log(`  ${done}/${batches.length} batches, $${spent.toFixed(4)} so far`);
        writeFileSync(CACHE, JSON.stringify(cache));
      }
    }
  }),
);
if (todo.length) {
  writeFileSync(CACHE, JSON.stringify(cache));
  console.log(`embedded ${todo.length} items, cost $${spent.toFixed(4)}`);
}

// vectors in one block, in the order of docs (time order)
const mat = new Float32Array(N * DIM);
docs.forEach((d, i) => {
  const v = cache[String(d.id)];
  if (!v) throw new Error(`no vector for item ${d.id}`);
  mat.set(v, i * DIM);
});
const dot = (a: number, b: number) => {
  let s = 0;
  const oa = a * DIM;
  const ob = b * DIM;
  for (let k = 0; k < DIM; k++) s += (mat[oa + k] as number) * (mat[ob + k] as number);
  return s;
};

const neighbors: Neighbors = (qi, dir, limit) => {
  const best: Array<[number, number]> = [];
  const [from, to] = dir === 'past' ? [0, qi] : [qi + 1, N];
  for (let j = from; j < to; j++) {
    const s = dot(qi, j);
    if (best.length < limit || s > (best[best.length - 1]?.[1] ?? -1)) {
      best.push([j, s]);
      best.sort((a, b) => b[1] - a[1]);
      if (best.length > limit) best.pop();
    }
  }
  return best;
};

writeReport({
  title: 'Novelty by embeddings (arm B, text-embedding-3-small, 512 numbers)',
  notes: [
    'Reading notes: "past" is only kept items (importance ≥ 6), so something may look novel because its neighbor was never kept. ' +
      'Cosine similarities of embeddings sit higher than word-overlap ones (unrelated items are often 0.1 to 0.3), so the numbers are not comparable with arm A. ' +
      '"Afterwards" lists items published later with similarity ≥ 0.6, nearest first.',
  ],
  docs,
  neighbors,
  out: OUT,
  days: Number(arg('days', '7')),
  minImportance: Number(arg('min-importance', '8')),
  top: Number(arg('top', '40')),
  followMin: 0.6,
});
