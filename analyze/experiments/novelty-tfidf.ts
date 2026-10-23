// Experiment, arm A: how novel is a kept item against the kept items published before it? (first story detection, by word overlap)
// Reads the real database in a READ ONLY transaction, sends nothing out, writes one markdown file to read by hand.
// Run: DB_POOL_MAX=1 pnpm tsx analyze/experiments/novelty-tfidf.ts --out <file.md> [--days 7] [--min-importance 8] [--top 40]
// Method: the text of an item is its title and the stage 2 summary (in the source's language more often than not: a Chinese feed has a
// Chinese summary). Each is a tf-idf vector of words and word pairs; novelty = 1 - cosine similarity to the most similar item published
// earlier. The same lookup run forward lists who reported something similar afterwards and how long after (the lead-lag column).
import { arg, loadDocs, writeReport, type Neighbors } from './novelty-common';

const OUT = arg('out', '');
if (!OUT) throw new Error('--out <file.md> is required');
const COMMON = 0.2; // words in more than this share of the items say nothing about an event

const STOP = new Set(
  `the and for that with from this have has had was were are will would could should been being into over after before about than then
  their there they them its his her him she who whom what when where which while also but not our out can may more most some any all
  said says say new one two its our you your per via amid between against during under`
    .split(/\s+/)
    .filter(Boolean),
);

function tokens(text: string): string[] {
  const words: string[] = [];
  for (const m of text.toLowerCase().matchAll(/[\p{L}\p{N}]+/gu)) {
    const w = m[0];
    if (/\p{Script=Han}/u.test(w)) {
      const chars = [...w]; // no spaces in Chinese: character pairs
      if (chars.length === 1) words.push(w);
      else for (let i = 0; i + 1 < chars.length; i++) words.push(`${chars[i]}${chars[i + 1]}`);
    } else if (w.length > 2 && !STOP.has(w)) words.push(w);
  }
  const out = [...words];
  for (let i = 0; i + 1 < words.length; i++) out.push(`${words[i]} ${words[i + 1]}`);
  return out;
}

const docs = await loadDocs();
const N = docs.length;

// tf-idf
const vocab = new Map<string, number>();
const df: number[] = [];
const counts = docs.map((d) => {
  const tf = new Map<number, number>();
  for (const w of tokens(d.text)) {
    let id = vocab.get(w);
    if (id === undefined) {
      id = vocab.size;
      vocab.set(w, id);
      df.push(0);
    }
    tf.set(id, (tf.get(id) ?? 0) + 1);
  }
  for (const id of tf.keys()) df[id] = (df[id] ?? 0) + 1;
  return tf;
});
const vecs = counts.map((tf) => {
  const vec = new Map<number, number>();
  let norm = 0;
  for (const [id, f] of tf) {
    if ((df[id] ?? 0) > COMMON * N) continue;
    const w = (1 + Math.log(f)) * (Math.log((N + 1) / ((df[id] ?? 0) + 1)) + 1);
    vec.set(id, w);
    norm += w * w;
  }
  norm = Math.sqrt(norm) || 1;
  for (const [id, w] of vec) vec.set(id, w / norm);
  return vec;
});
const postings: Array<{ doc: number[]; w: number[] }> = [];
vecs.forEach((vec, i) => {
  for (const [id, w] of vec) {
    const p = (postings[id] ??= { doc: [], w: [] });
    p.doc.push(i);
    p.w.push(w);
  }
});

const neighbors: Neighbors = (qi, dir, limit) => {
  const acc = new Map<number, number>();
  for (const [id, qw] of vecs[qi] ?? []) {
    const p = postings[id];
    if (!p) continue;
    for (let j = 0; j < p.doc.length; j++) {
      const d = p.doc[j] as number;
      if (dir === 'past') {
        if (d >= qi) break;
      } else if (d <= qi) continue;
      acc.set(d, (acc.get(d) ?? 0) + qw * (p.w[j] as number));
    }
  }
  return [...acc].sort((a, b) => b[1] - a[1]).slice(0, limit);
};

writeReport({
  title: 'Novelty by word overlap (arm A)',
  notes: [
    'Reading notes: "past" is only kept items (importance ≥ 6), so something may look novel because its neighbor was never kept. ' +
      'The idf includes later items. "Afterwards" lists items published later with similarity ≥ 0.3, nearest first.',
  ],
  docs,
  neighbors,
  out: OUT,
  days: Number(arg('days', '7')),
  minImportance: Number(arg('min-importance', '8')),
  top: Number(arg('top', '40')),
  followMin: 0.3,
});
