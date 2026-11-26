// Keyboard shortcuts of the digest pages: the part that does not touch the page (which key means what, where to start, how to
// step, what to find inside an item). Shortcuts.tsx does the rest. An "item" is whatever a page marks with `data-nav`: a point
// on the daily digest, a storyline on the weekly one. A "section" is whatever a page marks with `data-nav-section`: the top block
// and each desk; `]` and `[` jump between them, so nobody scrolls through a long desk to leave it.

export type Action =
  | 'next'
  | 'prev'
  | 'nextSection'
  | 'prevSection'
  | 'open'
  | 'mark'
  | 'copy'
  | 'download'
  | 'downloadMarked'
  | 'expand'
  | 'help'
  | 'escape';

const BY_KEY: Record<string, Action> = {
  j: 'next',
  k: 'prev',
  ']': 'nextSection',
  '[': 'prevSection',
  o: 'open',
  m: 'mark',
  c: 'copy',
  d: 'download',
  e: 'expand',
  '?': 'help',
  Escape: 'escape',
};

// What the help panel lists, and the ⓘ of the pages says.
export const HELP: { keys: string[]; what: string }[] = [
  { keys: ['j', 'k'], what: 'next / previous one' },
  { keys: [']', '['], what: 'next / previous section' },
  { keys: ['o'], what: 'open its first source' },
  { keys: ['m'], what: 'mark it' },
  { keys: ['c'], what: 'copy it as markdown' },
  { keys: ['d'], what: 'download only this one as .md' },
  { keys: ['shift', 'D'], what: 'download all the marked ones' },
  { keys: ['e'], what: 'open or close what is folded in it' },
  { keys: ['?'], what: 'this list' },
  { keys: ['esc'], what: 'close it, clear the selection' },
];

// A field somebody types in: the shortcuts must not take its letters. A checkbox or a button is not one.
export function isTypingTarget(target: unknown): boolean {
  const t = target as { tagName?: string; type?: string; isContentEditable?: boolean } | null | undefined; // an event's target is any EventTarget
  if (!t?.tagName) return false;
  const tag = t.tagName.toLowerCase();
  if (tag === 'textarea' || tag === 'select') return true;
  if (tag === 'input')
    return !['checkbox', 'radio', 'button', 'submit', 'reset', 'range', 'file'].includes(
      (t.type ?? 'text').toLowerCase(),
    );
  return t.isContentEditable === true;
}

export interface KeyLike {
  key: string;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  shiftKey?: boolean;
  target?: unknown;
}

// The action a key press asks for, or null. Never with Ctrl, Cmd or Alt (Ctrl+C is copy, Cmd+D is a bookmark), and never while
// typing in a field. A capital letter counts as the letter (Caps Lock), except that Shift+D is its own key: download all the marked.
export function actionFor(e: KeyLike): Action | null {
  if (e.ctrlKey || e.metaKey || e.altKey || isTypingTarget(e.target)) return null;
  if (e.key === 'D' && e.shiftKey) return 'downloadMarked';
  return BY_KEY[e.key.length === 1 ? e.key.toLowerCase() : e.key] ?? null;
}

// The item after or before the current one. It stops at the first and the last: it does not wrap round.
export function stepIndex(current: number, count: number, dir: 1 | -1): number {
  return Math.min(count - 1, Math.max(0, current + dir));
}

// Where to start when nothing is selected, for a page that has been scrolled: `next` goes to the first item that starts below the
// top edge of the screen, `prev` to the last one that starts above it (or the first item, when none does).
export function startIndex(tops: number[], dir: 1 | -1): number {
  if (tops.length === 0) return -1;
  const EDGE = 8;
  if (dir === 1) {
    const i = tops.findIndex((t) => t > EDGE);
    return i === -1 ? tops.length - 1 : i;
  }
  let last = 0;
  tops.forEach((t, i) => {
    if (t < -EDGE) last = i;
  });
  return last;
}

// Where a link of an item goes: the title of its first source, not a "discussion" link; failing that, any link out.
export function firstSourceUrl(item: ParentNode): string | null {
  const link =
    item.querySelector('.dg-source-title a[href^="http"]') ??
    item.querySelector('a[target="_blank"][href^="http"]:not(.dg-link)');
  return link?.getAttribute('href') ?? null;
}

// The control of an item that does `name` ('mark', 'copy', 'download'; see MarkdownActions).
export function actionControl(item: ParentNode, name: 'mark' | 'copy' | 'download'): HTMLElement | null {
  return item.querySelector<HTMLElement>(`[data-action="${name}"]`);
}

// What "expand" works on: the item itself when it is a <details> (a weekly storyline), else every fold inside it (a daily point's
// "Why it's here" notes and its "N more sources").
export function foldsOf(item: Element): HTMLDetailsElement[] {
  return item.matches('details')
    ? [item as HTMLDetailsElement]
    : Array.from(item.querySelectorAll<HTMLDetailsElement>('details'));
}

// Opens the folds of an item when any of them is closed, and closes them when all are open. Returns whether there was a fold.
export function toggleFolds(item: Element): boolean {
  const folds = foldsOf(item);
  if (folds.length === 0) return false;
  const open = folds.some((d) => !d.open);
  for (const d of folds) d.open = open;
  return true;
}
