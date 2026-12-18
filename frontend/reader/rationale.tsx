// What a model wrote to explain a forecast, shown as it was meant to be read: its paragraphs, its line breaks, and **bold** as bold, a
// [link](https://…) as a link. Nothing else of Markdown is read: a heading ("## Rationale") becomes a bold line, and the rest stays as text.
import type { ReactNode } from 'react';

// A line cut at its **bold** parts and its [links](https://…): "a **b** c" gives a, b (bold), c. A link keeps its text and its address, and
// only an http or https address makes one. Stars that do not close, and brackets that are no link, stay in the text.
export type Part = { text: string; bold?: true; href?: string };
export function lineParts(line: string): Part[] {
  const parts: Part[] = [];
  let rest = line;
  for (;;) {
    const m = /\*\*(.+?)\*\*|\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/.exec(rest);
    if (!m) break;
    if (m.index > 0) parts.push({ text: rest.slice(0, m.index) });
    parts.push(m[1] !== undefined ? { text: m[1], bold: true } : { text: m[2]!, href: m[3]! });
    rest = rest.slice(m.index + m[0].length);
  }
  if (rest) parts.push({ text: rest });
  return parts;
}

// The text as paragraphs of lines: a blank line starts a new paragraph.
export function paragraphs(text: string): string[][] {
  return text
    .trim()
    .split(/\n\s*\n/)
    .map((p) =>
      p
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean),
    )
    .filter((p) => p.length > 0);
}

function Line({ line }: { line: string }): ReactNode {
  const heading = /^#{1,6}\s+(.*)$/.exec(line);
  if (heading) return <strong>{heading[1]!.replace(/\*\*/g, '')}</strong>;
  return lineParts(line).map((p, i) =>
    p.bold ? (
      <strong key={i}>{p.text}</strong>
    ) : p.href ? (
      <a key={i} href={p.href} target="_blank" rel="noreferrer" className="accent">
        {p.text}
      </a>
    ) : (
      p.text
    ),
  );
}

export function Rationale({ text }: { text: string }) {
  return paragraphs(text).map((lines, i) => (
    <p key={i} className="story-summary q-rationale">
      {lines.map((line, j) => (
        <span key={j}>
          {j > 0 && <br />}
          <Line line={line} />
        </span>
      ))}
    </p>
  ));
}
