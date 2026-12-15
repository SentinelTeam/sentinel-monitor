// A list of what each key in the searchers' findings is, for the main model (docs/designs/deep-research-log.md, entry 20).
// A searcher writes "[n12]" after a claim, and the main model, which never sees the evidence itself, cannot tell whether n12 is a news item or
// (by a slip of the searcher) a thing a commenter wrote. The list says it: the kind, the source, the date and the title of every key the findings
// name, one line each. Pure: the keys and the evidence in, text out. It checks nothing (analyze/research/cite.ts still only checks that a key exists).
import { RESEARCH } from '../config';
import { clip } from '../items';
import { kindName } from '../lib/lookup';
import { type Evidence, TALK_KIND, hostOf } from './tools';

// The first line of the message, which also lets the loop recognise one it sent before (a saved session is read again).
export const SOURCE_LIST_HEADER = 'WHAT THE KEYS IN THESE FINDINGS ARE';

const KEY = /\[([ncptxwd]\d+)\]/g;

// The keys the texts name, each once, in the order they first appear.
export function keysNamed(texts: string[]): string[] {
  const seen = new Set<string>();
  for (const text of texts) for (const m of text.matchAll(KEY)) seen.add(m[1]!);
  return [...seen];
}

const TRAILER_ROOM = 45;
const day = (iso: string) => iso.slice(0, 10);
const oneLine = (s: string, n: number) => clip(s.replace(/\s+/g, ' ').trim(), n);

// One line for a key: "[n12] news · Reuters · 2026-11-10 · Title". A discussion is marked as a claim, a key the run never retrieved is said so.
export function describeKey(key: string, evidence: Evidence): string {
  const item = evidence.items.get(key);
  if (item)
    return `[${key}] ${kindName(item.kind)} · ${item.source} · ${day(item.publishedAt)} · ${oneLine(item.title ?? item.summary, 110)}`;
  const web = evidence.web.get(key);
  if (web) return `[${key}] web page · ${hostOf(web.url) || 'unknown site'} · ${oneLine(web.title, 110)}`;
  const talk = evidence.talk.get(key);
  if (talk)
    return `[${key}] DISCUSSION, a claim and not a fact · ${TALK_KIND[talk.kind] ?? talk.kind} · ${talk.source} · ${day(talk.publishedAt)} · ${oneLine(talk.title ?? talk.text, 110)}`;
  return `[${key}] NOT RETRIEVED in this run: do not cite it`;
}

// The message for the main model: one line for each of `keys`, at most `maxChars` characters in all (the rest are counted, not listed). Empty when
// there are no keys.
export function describeSources(keys: string[], evidence: Evidence, maxChars = RESEARCH.sourceListChars): string {
  if (!keys.length) return '';
  const head =
    `${SOURCE_LIST_HEADER} (key · kind · source · date · title). What a key's kind is decides what it can support: a news item, a web page or one of ` +
    'our items can support a fact; a discussion is what a person wrote, and a claim that rests only on discussions belongs in "What people are saying", ' +
    'not stated as a fact in another section, even if a finding wrote it with another key.';
  const lines: string[] = [];
  const room = maxChars - TRAILER_ROOM; // the line that counts what was left out must fit too
  let used = head.length;
  for (const key of keys) {
    const line = describeKey(key, evidence);
    if (used + line.length + 1 > room) break;
    lines.push(line);
    used += line.length + 1;
  }
  const left = keys.length - lines.length;
  return [head, ...lines, ...(left ? [`(${left} more ${left === 1 ? 'key' : 'keys'} not listed here)`] : [])].join(
    '\n',
  );
}

// The keys a saved conversation was already told about, so a resumed session does not list them twice.
export function keysListed(messages: { role: string; content?: string | null }[]): Set<string> {
  const out = new Set<string>();
  for (const m of messages) {
    if (m.role !== 'user' || !m.content?.startsWith(SOURCE_LIST_HEADER)) continue;
    for (const line of m.content.split('\n')) {
      const k = /^\[([ncptxwd]\d+)\] /.exec(line)?.[1];
      if (k) out.add(k);
    }
  }
  return out;
}
