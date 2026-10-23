// Shared by the novelty experiments (novelty-tfidf.ts, novelty-embeddings.ts): read the kept items, score them, write the markdown to read.
// Reads the real database in a READ ONLY transaction; writes nothing but the report file.
import { writeFileSync } from 'node:fs';
import { client as sql } from '../../store/db';

export const arg = (name: string, fallback: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? (process.argv[i + 1] ?? fallback) : fallback;
};

export interface Doc {
  id: number;
  kind: string;
  source: string;
  importance: number;
  publishedAt: Date;
  text: string; // title and stage 2 summary
  lang: string | null; // what the feed, subreddit or account says; often empty
}
interface Row {
  id: string;
  kind: string;
  source: string | null;
  importance: number;
  published_at: string;
  title: string | null;
  summary: string;
  lang: string | null;
}

const EN_WORDS = new Set('the and of to in that for with said on by is was are as at from'.split(' '));

// English when the feed says so. When it says nothing (or something that is not a language: "und", "zxx"), when at least 95% of
// the letters are Latin and common English words make up at least 8% of the words. A Russian or Hindi title in front of an
// English summary fails the first test, on purpose: the item is then mostly not English.
export function isEnglish(d: { lang: string | null; text: string }): boolean {
  if (d.lang && d.lang.length === 2) return d.lang === 'en';
  const letters = d.text.match(/\p{L}/gu) ?? [];
  if (letters.length === 0) return false;
  const latin = letters.filter((c) => /\p{Script=Latin}/u.test(c)).length;
  if (latin / letters.length < 0.95) return false;
  const words = d.text.toLowerCase().match(/[a-z]+/g) ?? [];
  return words.length > 0 && words.filter((w) => EN_WORDS.has(w)).length / words.length >= 0.08;
}

// Every kept item with a summary, oldest first (ties by id), so "before it" is "a smaller index".
// --lang en keeps only English items, as the scored items and as the past they are compared with.
export async function loadDocs(): Promise<Doc[]> {
  const rows = await sql.begin('read only', async (tx) => {
    return tx<Row[]>`
      SELECT a.id::text, a.kind, a.importance,
             coalesce('news:' || n.origin, 'r/' || sp.name, 'r/' || sc.name, '@' || t.author, '4chan:' || x.board) AS source,
             coalesce(n.published_at, p.published_at, c.published_at, t.published_at, x.published_at)::text AS published_at,
             coalesce(n.title, p.title) AS title, a.summary,
             coalesce(n.lang, sp.lang, sc.lang, t.lang) AS lang
      FROM analyzable_items a
      LEFT JOIN news_articles n ON n.id = a.news_article_id
      LEFT JOIN reddit_posts p ON p.id = a.reddit_post_id
      LEFT JOIN reddit_subreddits sp ON sp.id = p.subreddit_id
      LEFT JOIN reddit_comments c ON c.id = a.reddit_comment_id
      LEFT JOIN reddit_posts pc ON pc.id = c.post_id
      LEFT JOIN reddit_subreddits sc ON sc.id = pc.subreddit_id
      LEFT JOIN tweets t ON t.id = a.tweet_id
      LEFT JOIN chan_posts x ON x.id = a.chan_post_id
      WHERE a.state IN ('ready', 'reported') AND a.summary IS NOT NULL`;
  });
  await sql.end();
  const all = rows
    .map((r) => ({
      id: Number(r.id),
      kind: r.kind,
      source: r.source ?? r.kind,
      importance: r.importance,
      publishedAt: new Date(r.published_at),
      text: `${r.title ? `${r.title}. ` : ''}${r.summary}`,
      lang: r.lang,
    }))
    .sort((a, b) => a.publishedAt.getTime() - b.publishedAt.getTime() || a.id - b.id);
  if (arg('lang', 'all') !== 'en') return all;
  const english = all.filter(isEnglish);
  console.log(`--lang en: ${english.length} of ${all.length} kept items are English`);
  return english;
}

// The closest items before (dir 'past') or after (dir 'future') docs[qi], most similar first, as [index, similarity].
export type Neighbors = (qi: number, dir: 'past' | 'future', limit: number) => Array<[number, number]>;

interface ReportOptions {
  title: string;
  notes: string[];
  docs: Doc[];
  neighbors: Neighbors;
  out: string;
  days: number;
  minImportance: number;
  top: number;
  followMin: number; // a later item at least this similar counts as reporting the same thing
}

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}…` : s);
const day = (d: Date) => d.toISOString().slice(0, 16).replace('T', ' ');
const line = (d: Doc) => `${d.kind} · ${d.source} · ${day(d.publishedAt)} · imp ${d.importance}`;
const quant = (xs: number[], p: number) => xs[Math.min(xs.length - 1, Math.floor(p * xs.length))] ?? 0;

export function writeReport(o: ReportOptions): void {
  const { docs, neighbors } = o;
  const since = Date.now() - o.days * 86_400_000;
  const queries: Array<{ i: number; sim1: number; nov: number }> = [];
  docs.forEach((d, i) => {
    if (d.publishedAt.getTime() < since || d.importance < o.minImportance) return;
    const sim1 = neighbors(i, 'past', 1)[0]?.[1] ?? 0;
    queries.push({ i, sim1, nov: 1 - sim1 });
  });

  // within-kind rank, so that a kind with little history does not fill the top
  const byKind = new Map<string, number[]>();
  for (const q of queries) {
    const k = docs[q.i]?.kind ?? '';
    byKind.set(
      k,
      [...(byKind.get(k) ?? []), q.nov].sort((a, b) => a - b),
    );
  }
  const pct = (k: string, nov: number) => {
    const a = byKind.get(k) ?? [];
    return a.length ? a.filter((v) => v <= nov).length / a.length : 0;
  };

  function section(title: string, list: typeof queries): string {
    const out = [`## ${title}\n`];
    list.forEach((q, r) => {
      const d = docs[q.i] as Doc;
      out.push(`### ${r + 1}. novelty ${q.nov.toFixed(2)} — ${line(d)}`);
      out.push(`> ${clip(d.text, 360)}\n`);
      out.push('Most similar before it:');
      for (const [j, s] of neighbors(q.i, 'past', 3)) {
        const n = docs[j] as Doc;
        out.push(`- ${s.toFixed(2)} · ${line(n)} · ${clip(n.text, 140)}`);
      }
      const later = neighbors(q.i, 'future', 8).filter(([, s]) => s >= o.followMin);
      out.push(
        later.length
          ? `\nAfterwards (similarity ≥ ${o.followMin}):`
          : `\nAfterwards: nothing similar (similarity ≥ ${o.followMin}).`,
      );
      for (const [j, s] of later) {
        const n = docs[j] as Doc;
        const hours = (n.publishedAt.getTime() - d.publishedAt.getTime()) / 3_600_000;
        out.push(`- +${hours.toFixed(1)} h · ${s.toFixed(2)} · ${n.kind} · ${n.source}`);
      }
      out.push('\nYour mark: [ ] really novel  [ ] novel but trivial  [ ] not novel\n');
    });
    return out.join('\n');
  }

  const novs = queries.map((q) => q.nov).sort((a, b) => a - b);
  const sims = queries.map((q) => q.sim1).sort((a, b) => a - b);
  const kinds = [...byKind.entries()].map(([k, a]) => `${k} ${a.length}`).join(', ');
  const top = [...queries].sort((a, b) => b.nov - a.nov).slice(0, o.top);
  const topKind = [...queries]
    .sort((a, b) => pct(docs[b.i]?.kind ?? '', b.nov) - pct(docs[a.i]?.kind ?? '', a.nov) || b.nov - a.nov)
    .slice(0, o.top);
  const mix = (list: typeof queries) => {
    const m = new Map<string, number>();
    for (const q of list) m.set(docs[q.i]?.kind ?? '', (m.get(docs[q.i]?.kind ?? '') ?? 0) + 1);
    return [...m.entries()].map(([k, n]) => `${k} ${n}`).join(', ');
  };

  writeFileSync(
    o.out,
    [
      `# ${o.title} — ${new Date().toISOString().slice(0, 10)}\n`,
      `Kept items: ${docs.length} (${day(docs[0]?.publishedAt ?? new Date())} to ${day(docs[docs.length - 1]?.publishedAt ?? new Date())}). ` +
        `Scored: those published in the last ${o.days} days with importance ≥ ${o.minImportance}: ${queries.length} (${kinds}).`,
      `Similarity to the closest earlier item, quantiles 10/25/50/75/90%: ${[0.1, 0.25, 0.5, 0.75, 0.9].map((p) => quant(sims, p).toFixed(2)).join(' / ')}.`,
      `Novelty quantiles 50/75/90/99%: ${[0.5, 0.75, 0.9, 0.99].map((p) => quant(novs, p).toFixed(2)).join(' / ')}.\n`,
      `Mix of the raw top ${o.top}: ${mix(top)}. Mix of the within-kind top ${o.top}: ${mix(topKind)}.\n`,
      ...o.notes,
      '',
      section(`A. Top ${o.top} by novelty`, top),
      section(`B. Top ${o.top} by novelty within its kind`, topKind),
    ].join('\n'),
  );
  console.log(`wrote ${o.out}: ${queries.length} scored of ${docs.length} kept items`);
}
