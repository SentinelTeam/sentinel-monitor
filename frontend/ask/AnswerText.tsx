// The answer to a question about a run, as text with its sources: a few paragraphs or a list, **bold** on a date or a name, and each "[n12]" as a small mark
// that says what the source is when you hover it. A discussion post ([d4]) is marked as what a person wrote, in the amber of the page's other claims.
import type { ReactNode } from 'react';
import type { Research } from '../../api/contract';
import { citeParts, lookupBlocks } from './lookup';

// What a key is, to show on hover: the source and what it says; for a post, that a person wrote it.
type Found = {
  items: { key: string; source: string; title: string | null; summary: string }[];
  web: { key: string; title: string; url: string }[];
  talk: { key: string; source: string; title: string | null; text: string }[];
};

// `extra`: sources that are not in the run yet (what a check found and the person has not used).
export function sourceTip(run: Research, key: string, extra?: Found): string | undefined {
  const items = [...(run.report?.items ?? run.session?.evidence.items ?? []), ...(extra?.items ?? [])];
  const web = [...(run.report?.web ?? run.session?.evidence.web ?? []), ...(extra?.web ?? [])];
  const talk = [...(run.report?.talk ?? run.session?.evidence.talk ?? []), ...(extra?.talk ?? [])];
  const item = items.find((i) => i.key === key);
  if (item) return `${item.source}: ${(item.title ?? item.summary).slice(0, 160)}`;
  const page = web.find((w) => w.key === key);
  if (page) return `${page.title} (${page.url})`;
  const post = talk.find((t) => t.key === key);
  return post ? `What a person wrote, not a fact. ${post.source}: ${post.text.slice(0, 160)}` : undefined;
}

export function AnswerText({ text, run, extra }: { text: string; run: Research; extra?: Found }) {
  const cites = (line: string, from: number): ReactNode[] =>
    citeParts(line).map((p, i) =>
      'text' in p ? (
        p.text
      ) : (
        <span
          key={from + i}
          className={`st-cite${p.cite.startsWith('d') ? ' st-cite-talk' : ''}`}
          title={sourceTip(run, p.cite, extra)}
        >
          [{p.cite}]
        </span>
      ),
    );
  const inline = (line: string): ReactNode[] =>
    line
      .split(/\*\*(.+?)\*\*/g)
      .flatMap((part, i): ReactNode[] =>
        i % 2 === 1 ? [<strong key={`b${i}`}>{cites(part, i * 100)}</strong>] : cites(part, i * 100),
      ) as ReactNode[];
  return (
    <>
      {lookupBlocks(text).map((b, i) =>
        b.kind === 'ul' ? (
          <ul key={i} className="st-answer-list">
            {b.lines.map((l, j) => (
              <li key={j}>{inline(l)}</li>
            ))}
          </ul>
        ) : (
          <p key={i}>{inline(b.kind === 'h' ? `**${b.lines[0]}**` : b.lines[0]!)}</p>
        ),
      )}
    </>
  );
}
