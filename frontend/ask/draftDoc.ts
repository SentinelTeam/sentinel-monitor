// The draft of a research, between the text that is stored and the document the editor works on (frontend/ask/DraftEditor.tsx).
// What is stored stays plain text, because the agent, the citation check and the export read it: "## " headings, paragraphs, "- " lines, **bold**, and
// "[w26]" marking a source. The editor shows the same thing as headings, lists, bold and source chips. Nothing here touches the browser.
import { citeParts } from './lookup';

// A node of the editor's document (ProseMirror JSON), as far as this file needs it.
export type DocNode = {
  type?: string;
  attrs?: Record<string, unknown>;
  content?: DocNode[];
  text?: string;
  marks?: { type: string }[];
};

// Text the agent proposes for the document: the person accepts it (it becomes part of their draft) or rejects it. It is never saved with the draft.
export type Proposal = {
  id: string;
  kind: 'check' | 'section'; // what an agent the person sent found, or the agent's own version of a section after a round
  title: string; // the question the agent was sent with, or the section's heading
  text: string;
};

const BOLD = [{ type: 'bold' }];

// One line into text, bold text and source chips.
function inline(line: string): DocNode[] {
  const out: DocNode[] = [];
  line.split(/\*\*(.+?)\*\*/g).forEach((part, i) => {
    for (const p of citeParts(part)) {
      if ('cite' in p) out.push({ type: 'citation', attrs: { key: p.cite } });
      else if (p.text)
        out.push(i % 2 === 1 ? { type: 'text', text: p.text, marks: BOLD } : { type: 'text', text: p.text });
    }
  });
  return out;
}

const block = (type: string, content: DocNode[], attrs?: Record<string, unknown>): DocNode => ({
  type,
  ...(attrs ? { attrs } : {}),
  ...(content.length ? { content } : {}),
});

// Headings ("# " to "### "), runs of "- " lines as a list, and every other run of lines as one paragraph that keeps its line breaks (so a numbered
// list or a table written as text comes back the way it went in).
export function textToDoc(text: string): DocNode {
  const blocks: DocNode[] = [];
  let para: string[] = [];
  let list: string[] = [];
  const flush = () => {
    if (para.length)
      blocks.push(
        block(
          'paragraph',
          para.flatMap((l, i) => (i ? [{ type: 'hardBreak' }, ...inline(l)] : inline(l))),
        ),
      );
    if (list.length)
      blocks.push(
        block(
          'bulletList',
          list.map((l) => block('listItem', [block('paragraph', inline(l))])),
        ),
      );
    para = [];
    list = [];
  };
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    const heading = /^(#{1,3})\s+(.+)$/.exec(line);
    const item = /^[-*]\s+(.+)$/.exec(line);
    if (!line) flush();
    else if (heading) {
      flush();
      blocks.push(block('heading', inline(heading[2]!.replace(/\*\*/g, '')), { level: heading[1]!.length }));
    } else if (item) {
      if (para.length) flush();
      list.push(item[1]!);
    } else {
      if (list.length) flush();
      para.push(line);
    }
  }
  flush();
  return { type: 'doc', content: blocks.length ? blocks : [{ type: 'paragraph' }] };
}

// The inline content of a block back into text. `flat`: a line break becomes a space (a heading or a list line is one line).
function inlineText(nodes: DocNode[] | undefined, flat: boolean, plain = false): string {
  const runs: { bold: boolean; s: string }[] = [];
  for (const n of nodes ?? []) {
    const bold = !plain && n.type === 'text' && !!n.marks?.some((m) => m.type === 'bold');
    const s =
      n.type === 'text'
        ? (n.text ?? '')
        : n.type === 'citation'
          ? `[${String(n.attrs?.key ?? '')}]`
          : n.type === 'hardBreak'
            ? flat
              ? ' '
              : '\n'
            : '';
    const last = runs[runs.length - 1];
    if (last && last.bold === bold) last.s += s;
    else runs.push({ bold, s });
  }
  return runs
    .map((r) => {
      if (!r.bold) return r.s;
      const core = r.s.trim(); // the spaces around bold text go outside the marks
      if (!core) return r.s;
      return `${r.s.slice(0, r.s.indexOf(core))}**${core}**${r.s.slice(r.s.indexOf(core) + core.length)}`;
    })
    .join('');
}

const lines = (s: string) =>
  s
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .join('\n');

// What is saved: the document as text. A proposed block is not part of the draft, so it is left out.
export function docToText(doc: DocNode): string {
  const out: string[] = [];
  const walk = (nodes: DocNode[] | undefined) => {
    for (const n of nodes ?? []) {
      if (n.type === 'heading') {
        const t = inlineText(n.content, true, true).trim();
        if (t) out.push(`${'#'.repeat(Math.min(3, Math.max(1, Number(n.attrs?.level ?? 2))))} ${t}`);
      } else if (n.type === 'paragraph') {
        const t = lines(inlineText(n.content, false));
        if (t) out.push(t);
      } else if (n.type === 'bulletList' || n.type === 'orderedList') {
        const items = (n.content ?? [])
          .map((li) => listLine(li))
          .filter(Boolean)
          .map((t) => `- ${t}`);
        if (items.length) out.push(items.join('\n'));
      } else if (n.type !== 'proposal') walk(n.content);
    }
  };
  walk(doc.content);
  return out.join('\n\n');
}
// A list line: everything inside it on one line (a list inside a list is not kept as one).
function listLine(item: DocNode): string {
  const parts: string[] = [];
  const walk = (nodes: DocNode[] | undefined) => {
    for (const n of nodes ?? []) {
      if (n.type === 'paragraph' || n.type === 'heading') parts.push(inlineText(n.content, true).trim());
      else walk(n.content);
    }
  };
  walk(item.content);
  return parts.filter(Boolean).join(' ');
}

// The text the way the editor gives it back when nothing was edited: what "is there something to save" compares against.
export const tidyDraft = (text: string): string => docToText(textToDoc(text));

// The "## " sections of a text: each heading with everything under it, down to the next "## ".
export function sections(text: string): { title: string; text: string }[] {
  const out: { title: string; lines: string[] }[] = [];
  for (const line of text.split('\n')) {
    const h = /^##\s+(.+)$/.exec(line.trim());
    if (h) out.push({ title: h[1]!.replace(/\*\*/g, '').trim(), lines: [line.trim()] });
    else out[out.length - 1]?.lines.push(line);
  }
  return out.map((s) => ({ title: s.title, text: s.lines.join('\n').trim() }));
}

const squash = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim();
const sameTitle = (a: string, b: string) => squash(a) === squash(b);

// After a round, the agent's working draft against the person's own: each section of the agent's that the person's draft does not already hold, word
// for word, is proposed. "Still open" is the agent's list of leads, which the page shows on its own. `decided`: the ones already accepted or rejected.
export function sectionProposals(agent: string, mine: string, round: number, decided: ReadonlySet<string>): Proposal[] {
  const have = squash(tidyDraft(mine));
  return sections(agent)
    .filter((s) => !sameTitle(s.title, 'Still open') && s.text.includes('\n'))
    .filter((s) => !have.includes(squash(tidyDraft(s.text))))
    .map((s) => ({ id: `r${round}:${squash(s.title)}`, kind: 'section' as const, title: s.title, text: s.text }))
    .filter((p) => !decided.has(p.id));
}

// Where a section sits among the top blocks of a document: from its heading up to the next heading of the same level or above. `blocks`: for each top
// block, its heading (level and text) or null. null when no heading has that title.
export function sectionRange(
  blocks: ({ level: number; text: string } | null)[],
  title: string,
): { from: number; to: number } | null {
  const from = blocks.findIndex((b) => b !== null && sameTitle(b.text, title));
  if (from < 0) return null;
  const level = blocks[from]!.level;
  let to = from + 1;
  while (to < blocks.length && !(blocks[to] !== null && blocks[to]!.level <= level)) to++;
  return { from, to };
}
