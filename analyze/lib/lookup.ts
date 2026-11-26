// The parts of an event lookup that need no database: the words of a description, merging the two searches, what is sent to the model, and
// checking what comes back (docs/designs/event-lookup.md).
import { z } from 'zod';
import { LOOKUP } from '../config';
import { clip } from '../items';

// Words that say nothing about an event. Short on purpose: a name or a place is never in it.
const STOP = new Set(
  `the and for with that this from have has had was were are been being will would could should about after before over into than then
   there their they them its his her she him who whom what when where which while also but not just very more most some such only said says
   say new news today yesterday recently happened happen event events please tell what do you we have any all information`.split(
    /\s+/,
  ),
);

// The words of a description worth searching for, lower case, each once, in the order they come, at most LOOKUP.maxTerms. Letters and digits
// of any alphabet (the description may be in Russian), at least 3 characters (a letter and a digit, like "G7", is enough).
export function searchTerms(description: string): string[] {
  const seen = new Set<string>();
  for (const w of description.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []) {
    // A number says little ("11,000" falls apart into 11 and 000); only one of 4 digits or more (a year) counts. G7 and H5N1 are kept.
    if (/^\p{N}+$/u.test(w) ? w.length < 4 : w.length < 3 && !/^\p{L}\p{N}$/u.test(w)) continue;
    if (STOP.has(w)) continue;
    seen.add(w);
    if (seen.size >= LOOKUP.maxTerms) break;
  }
  return [...seen];
}

// The text in lower case without accents ("Peña" is "pena"), which is how the stored words of an item are compared.
const plain = (text: string): string =>
  text
    .normalize('NFD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase();

// How many of the terms are in the text (a plain substring, so "missile" is in "missiles"), whatever the accents.
export function termsIn(terms: string[], text: string): number {
  const t = plain(text);
  return terms.filter((w) => t.includes(plain(w))).length;
}

export interface Hit {
  id: number; // analyzable_items.id
  similarity: number | null; // cosine of its vector to the description's, 1 is the same text
  words: number; // how many of the description's terms its title and summary contain
}

// The bar a hit must reach: at least LOOKUP.minSimilarity, and within LOOKUP.relativeBand of the best hit of the lists. Its own function so that
// the research trace can show the bar a search used (mergeHits applies this same one).
export function similarityBar(hits: Hit[]): number {
  const best = Math.max(0, ...hits.map((h) => h.similarity ?? 0));
  return Math.max(LOOKUP.minSimilarity, best - LOOKUP.relativeBand);
}

// Merges the two searches. `byMeaning` and `byWords` are each best first, and every hit has the similarity of its vector to the description.
// The bar: at least LOOKUP.minSimilarity, and within LOOKUP.relativeBand of the best hit. An item the word search found needs two of the
// description's terms (one when it has only one or two) and may be LOOKUP.wordSlack under the bar, since an exact name matters more than
// the closeness of a vector. Reciprocal rank fusion orders what is left, so an item both searches like comes first, and no score has to be
// compared with a score of the other kind. When nothing reaches the bar the answer is an empty list.
export function mergeHits(byMeaning: Hit[], byWords: Hit[], termCount: number, limit = LOOKUP.maxItems): Hit[] {
  const needWords = termCount <= 2 ? 1 : 2;
  const bar = similarityBar([...byMeaning, ...byWords]);
  const score = new Map<number, number>();
  const hits = new Map<number, Hit>();
  const add = (list: Hit[]) =>
    list.forEach((h, rank) => {
      score.set(h.id, (score.get(h.id) ?? 0) + 1 / (60 + rank));
      const have = hits.get(h.id);
      hits.set(h.id, {
        id: h.id,
        similarity: h.similarity ?? have?.similarity ?? null,
        words: Math.max(h.words, have?.words ?? 0),
      });
    });
  add(byMeaning.filter((h) => (h.similarity ?? 0) >= bar));
  add(byWords.filter((h) => h.words >= needWords && (h.similarity ?? 1) >= bar - LOOKUP.wordSlack));
  return [...hits.values()].sort((a, b) => score.get(b.id)! - score.get(a.id)! || a.id - b.id).slice(0, limit);
}

// The same headline from many outlets is one story syndicated, not many perspectives, and it would fill the places meant for different ones.
// Keeps the first of each (the list is best first) and counts the others. Items with no title, or a short one, are never merged.
export function collapseCopies<T extends { title: string | null }>(items: T[]): (T & { copies: number })[] {
  const first = new Map<string, number>();
  const out: (T & { copies: number })[] = [];
  for (const item of items) {
    const key = (item.title ?? '')
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, ' ')
      .trim();
    const at = key.length >= 15 ? first.get(key) : undefined;
    if (at !== undefined) out[at]!.copies++;
    else {
      if (key.length >= 15) first.set(key, out.length);
      out.push({ ...item, copies: 1 });
    }
  }
  return out;
}

export interface Found {
  key: string; // n12, p3, c9, t5, x7: what the answer cites
  kind: string;
  source: string; // the feed, "r/subreddit", "@author" or "4chan/board"
  title: string | null;
  summary: string; // the stage 2 summary
  url: string | null;
  discussionUrl: string | null;
  publishedAt: string; // ISO
  lang: string | null;
  similarity: number | null;
  copies: number; // 1, or how many items had this same headline (syndicated copies are shown once)
}

const KINDS: Record<string, string> = {
  news_article: 'news',
  reddit_post: 'Reddit post',
  reddit_comment: 'Reddit comment',
  tweet: 'tweet',
  chan_post: '4chan post',
};
export const kindName = (kind: string) => KINDS[kind] ?? kind;

const day = (iso: string) => iso.slice(0, 10);

// What the model reads: one block per item, newest first as given, each with the key it is to cite.
export function renderFound(items: Found[]): string {
  return items
    .map((i) => {
      const lang = i.lang && i.lang !== 'en' ? ` · language ${i.lang}` : '';
      const lines = [`[${i.key}] ${kindName(i.kind)} · ${i.source} · ${day(i.publishedAt)}${lang}`];
      if (i.title) lines.push(`TITLE: ${clip(i.title, 200)}`);
      lines.push(`SUMMARY: ${clip(i.summary, LOOKUP.itemChars)}`);
      if (i.copies > 1) lines.push(`(${i.copies - 1} more items carried this same headline)`);
      return lines.join('\n');
    })
    .join('\n\n');
}

export const LookupAnswer = z.strictObject({ summary: z.string().min(1) });

const CITE = /\[([ncptx]\d+)\]/g;

// The answer as the model wrote it, with every [n12] marker that does not name an item we sent taken out. Returns the text and the keys it
// cites, in the order they first appear.
export function cleanCitations(summary: string, offered: Set<string>): { text: string; cited: string[] } {
  const cited: string[] = [];
  const text = summary
    .replace(CITE, (whole, key: string) => {
      if (!offered.has(key)) return '';
      if (!cited.includes(key)) cited.push(key);
      return whole;
    })
    .replace(/[ \t]+([.,;:!?])/g, '$1') // a removed marker leaves a space before the punctuation
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
  return { text, cited };
}
