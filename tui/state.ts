// What the TUI is showing, and what each key does to it. No terminal and no network here: main.tsx draws `derive(state)` and hands every key
// to `press`, which returns the next state. Keys can arrive several at once (a held arrow, a paste), so `press` reads only the state it is given.
import type { Key } from 'ink';
import type { ReaderAction } from '../api/schemas';
import type { WebSearchResult } from '../api/schemas';
import {
  actionOf,
  inPeriod,
  itemIds,
  joinMarked,
  markedFileName,
  markedSplit,
  onlyKind,
  threatGroups,
  toggleMarked,
  type Marked,
  type Period,
} from '../frontend/reader/marked';
import { markdownFileName, type ExportFormat } from '../frontend/reader/markdown';
import { cardHtml, cardOf, type Card } from './card';
import type { ReadMarks } from './local';
import { filterRegex, wrapLines, type Line, type Row, type View } from './rows';
import type { Loaded } from './views';

export const TABS: { name: string; view: View }[] = [
  { name: 'Daily', view: { tab: 'daily', date: 'latest' } },
  { name: 'Weekly', view: { tab: 'weekly', date: 'latest' } },
  { name: 'Countries', view: { tab: 'countries', days: 7 } },
  { name: 'Possibly new', view: { tab: 'new', days: 7 } },
];
// A country's items are part of Countries.
export const tabOf = (view: View): number =>
  view.tab === 'country' ? 2 : TABS.findIndex((t) => t.view.tab === view.tab);

export const HELP: Line[] = [
  { text: 'Keys', tone: 'title' },
  { text: '' },
  { text: 'Moving', tone: 'label' },
  { text: '1-4, Tab: Change screen (Daily, Weekly, Countries, Possibly new)' },
  { text: '^/v: Navigate        <>: Change page (on an item: previous / next item)' },
  { text: '] [: Next / previous section (the desks of Daily and Weekly)' },
  { text: '. ,: Next / previous day or week; on the other screens a longer / shorter period' },
  { text: 'Enter: View details (on a country: its items)        ESC/Backspace: Back' },
  { text: 'B: The report in brief (Daily, Weekly)        T: Weekly: the general report, or a topic’s' },
  { text: 'O: Open the source in the browser        D: Open the discussion (a Reddit post’s own page)' },
  { text: '1-9 on a page: Open the source a numbered marker [n] stands for' },
  { text: '/: Search the web for the title, to find a better source: Enter opens a result, S saves it to the minutes' },
  { text: '' },
  { text: 'Reviewing a report (Daily: a point; Weekly: a storyline)', tone: 'label' },
  { text: 'M: Mark it, to export it later with the other marked ones (* in the list)' },
  { text: 'Y: Copy it with its best sources        W: Write only this one as a .md file' },
  { text: 'Shift+Y: Copy the marked of this day or week        Shift+W: Write all the marked as one file' },
  { text: 'Shift+M: The marked ones: write all, weekly only, daily only, copy, clear' },
  { text: 'Shift+F: Plain text or markdown, for the copies and the files' },
  { text: 'I: Write it as an image to share, the size of a phone screen (a .png; on an item alone, the item)' },
  {
    text: 'Shift+I: The same, after editing its text in the editor (VISUAL, EDITOR, else nvim): saved and quit, it is drawn',
  },
  { text: 'S: Append it to the minutes file (MINUTES_FOLDER)' },
  { text: '' },
  { text: 'Reading', tone: 'label' },
  { text: 'x: Read / not read ([x])        Shift+X: The whole page; again takes it back' },
  {
    text: 'C: Daily: the main items of the point as read (or, on a + row, the rest of it), and go on; again takes it back. Weekly: the block of similar storylines (the rows of one colour)',
  },
  { text: '   A point lists its 3 most important items first; the rest have a + before the point' },
  { text: 'R: Hide / show what is read        Ctrl+R: Load again' },
  {
    text: 'F: Filter: read and hide the items whose title matches (a regular expression; ANY(x)ANY(y) for both words)',
  },
  { text: 'Q: Quit' },
  { text: '' },
  { text: 'What is read and what is marked are kept on this machine.', tone: 'dim' },
  {
    text: 'Marking, copying, writing and images need a sign-in (pnpm tui login <site>): each is kept with your name.',
    tone: 'dim',
  },
];

// list: the rows. detail, brief, help, marked: a page of lines. search: the results of a web search, a list of its own. quit, clear: a
// question on the bottom line, over the list or the marked ones.
export type Mode = 'list' | 'detail' | 'brief' | 'help' | 'marked' | 'search' | 'quit' | 'clear';
export interface Prompt {
  kind: 'filter';
  text: string;
}

// A web search for a better source of an item (/), as eye-of-sauron's W: the title is searched, and the results are a list to open or save.
export interface WebSearch {
  query: string;
  summary: string; // of the item searched for: what S saves under the title of the result
  from: 'list' | 'detail'; // where Esc goes back to
  results?: WebSearchResult[]; // not there yet: still searching
  error?: string;
  at: number; // the result under the cursor
}

export interface State {
  stack: View[]; // the last is on screen; Countries → a country is two deep
  reloads: number; // Ctrl+R adds one: the same screen, asked again
  result: { key: string; data?: Loaded; error?: string }; // the last answer, and the request (requestKey) it answers
  selected: number;
  scroll: number; // of a page of lines (details, brief, help, the marked ones)
  mode: Mode;
  prompt: Prompt | null;
  marks: ReadMarks; // what is read
  kept: Marked[]; // what is marked for the export, in the order marked
  format: ExportFormat;
  hideRead: boolean;
  status: string; // one message on the bottom line, until the next key
  drawing: boolean; // an image is being drawn (I, Shift+I): the effect says when it is done (drawn)
  search: WebSearch | null; // the web search on screen (mode 'search')
}

export const initialState = (marks: ReadMarks, kept: Marked[] = [], format: ExportFormat = 'plain'): State => ({
  stack: [TABS[0]!.view],
  reloads: 0,
  result: { key: '' },
  selected: 0,
  scroll: 0,
  mode: 'list',
  prompt: null,
  marks,
  kept,
  format,
  hideRead: false,
  status: '',
  drawing: false,
  search: null,
});

export const requestKey = (s: State): string => `${JSON.stringify(s.stack.at(-1))}#${s.reloads}`;

export interface Size {
  columns: number;
  rows: number;
}

export const formatName = (format: ExportFormat): string => (format === 'plain' ? 'plain text' : 'markdown');

// The marked ones as a page: how many, and their headlines under each threat, in the order the file will have them.
function markedPage(s: State): Line[] {
  if (s.kept.length === 0)
    return [
      { text: 'Marked', tone: 'title' },
      { text: '' },
      { text: 'Nothing is marked. M marks a point (Daily) or a storyline (Weekly).', tone: 'dim' },
    ];
  return [
    { text: `Marked: ${s.kept.length} (${markedSplit(s.kept)}) · written as ${formatName(s.format)}`, tone: 'title' },
    ...threatGroups(s.kept).flatMap((g) => [
      { text: '' },
      { text: g.desk, tone: 'label' as const },
      ...g.items.map((m) => ({ text: `  ${m.headline}` })),
    ]),
  ];
}

// The last row before `at` that is something to read (not a header or an empty line), or -1.
function itemBefore(list: Row[], at: number): number {
  for (let i = Math.min(at, list.length) - 1; i >= 0; i--) if (!list[i]!.gap) return i;
  return -1;
}

export function derive(s: State, size: Size) {
  const view = s.stack.at(-1)!;
  const loading = s.result.key !== requestKey(s);
  const data = loading ? undefined : s.result.data;
  const error = loading ? undefined : s.result.error;
  const all = data?.rows ?? [];
  const shown = s.hideRead ? all.filter((r) => !(r.id && s.marks.has(r.id))) : all;
  // A header stays only above a row of its group, and an empty line only between two things: not when what they go with is hidden.
  const headed = shown.filter((r, i) => !r.gap || !r.title || (shown[i + 1] && !shown[i + 1]!.gap));
  const list = headed.filter((r, i) => !r.gap || r.title || (i > 0 && i < headed.length - 1));
  const pageSize = Math.max(1, size.rows - 4); // the tabs, the heading and the bottom line; one line stays free so the screen never scrolls
  // The cursor never rests on a header or an empty line: it goes to the row after it, or with none after, the one before.
  const asked = Math.min(s.selected, Math.max(0, list.length - 1));
  const after = list.findIndex((r, i) => i >= asked && !r.gap);
  const at = after >= 0 ? after : Math.max(0, itemBefore(list, list.length));
  const items = list.filter((r) => !r.gap).length;
  const page = Math.floor(at / pageSize);
  const pages = Math.max(1, Math.ceil(list.length / pageSize));
  const row = list[at];
  const paragraphs =
    s.mode === 'help'
      ? HELP
      : s.mode === 'marked' || s.mode === 'clear'
        ? markedPage(s)
        : s.mode === 'brief'
          ? (data?.brief?.lines ?? [])
          : s.mode === 'detail'
            ? (row?.detail ?? [])
            : [];
  const lines = wrapLines(paragraphs, size.columns - 1);
  const lastScroll = Math.max(0, lines.length - pageSize);
  return {
    view,
    loading,
    data,
    error,
    list,
    items, // the rows that are something to read: not the headers and the empty lines
    position: list.slice(0, at + 1).filter((r) => !r.gap).length, // of the cursor among them, from 1
    pageSize,
    at,
    page,
    pages,
    row,
    lines,
    lastScroll,
    scroll: Math.min(s.scroll, lastScroll),
    read: new Set(all.filter((r) => r.id && s.marks.has(r.id)).map((r) => r.id)).size,
    keptIds: new Set(s.kept.map((m) => m.id)),
    // The links of the numbered markers on the page shown.
    cites: s.mode === 'brief' ? (data?.brief?.cites ?? []) : s.mode === 'detail' ? (row?.cites ?? []) : [],
  };
}

// What a key may do outside the screen.
export interface Effects {
  open(url: string): void; // in the browser; throws when it is not a web link
  save(text: string): string; // appends to the minutes; returns the file, throws when it cannot
  copy(text: string): string; // to the clipboard; returns how
  write(name: string, text: string): string; // a file of the export; returns the file
  // Starts drawing a card (card.ts) as a .png of the export. It takes seconds, so this returns at once; what to say comes later,
  // through `drawn`.
  image(name: string, html: string): void;
  // Opens the card's text in the editor, and draws what is saved when it is quit (Shift+I). As `image`, what to say comes through
  // `drawn`; the screen is the editor's meanwhile.
  edit(name: string, card: Card): void;
  // Starts a web search (the API's /web-search). It returns at once; the answer comes later, through `found`.
  search(query: string): void;
  storeMarks(marks: ReadMarks): void;
  storeKept(kept: Marked[]): void;
  storeFormat(format: ExportFormat): void;
  // Who is signed in, as the API says (GET /me); null when nobody is, or while it is not known yet. Marking, copying, writing and
  // drawing need a person: each is reported with their name.
  person: string | null;
  // Reports what the person just did with a point or a storyline (POST /reader-actions). It returns at once and never fails here:
  // a report that cannot be sent is dropped.
  record(actions: ReaderAction[]): void;
  quit(): void;
  today(): string; // YYYY-MM-DD
  topics: string[]; // the topics that have a weekly of their own
}

const SEARCH_CHARS = 400; // the longest query /web-search takes (api/web-search/controller.ts)

export const said = (err: unknown): string => (err instanceof Error ? err.message : String(err));

// The image asked for with I is done, or could not be drawn: the bottom line says so, and I is free again.
export const drawn = (s: State, status: string): State => ({ ...s, drawing: false, status });
// The web search asked for with / has answered, or failed. An answer to a search that is no longer the one on screen is dropped.
export const found = (s: State, query: string, answer: WebSearchResult[] | string): State =>
  !s.search || s.search.query !== query || s.search.results || s.search.error
    ? s
    : { ...s, search: { ...s.search, ...(typeof answer === 'string' ? { error: answer } : { results: answer }) } };
// Does something outside the screen and says so on the bottom line, or says why it could not.
function attempt(s: State, work: () => string): State {
  try {
    return { ...s, status: work() };
  } catch (err) {
    return { ...s, status: said(err) };
  }
}

function go(s: State, stack: View[]): State {
  return { ...s, stack, selected: 0, scroll: 0, mode: 'list' };
}

// `rows`: the rows the person said were read, or not read any more, to report (x, C, Shift+X): each one that changed, once. Left
// out when the read mark comes with something else that is reported by itself (a mark for the export, a filter).
function mark(s: State, fx: Effects, ids: string[], to?: boolean, rows: Row[] = []): State {
  const wanted = ids.filter(Boolean);
  if (wanted.length === 0) return s;
  const marks = new Map(s.marks);
  for (const id of wanted) {
    if (to ?? !marks.has(id)) marks.set(id, fx.today());
    else marks.delete(id);
  }
  const changed = (r: Row, i: number) =>
    !!r.id && s.marks.has(r.id) !== marks.has(r.id) && rows.findIndex((o) => o.id === r.id) === i;
  const now = rows.filter(changed);
  report(fx, 'read', now.filter((r) => marks.has(r.id)).map(subject));
  report(fx, 'unread', now.filter((r) => !marks.has(r.id)).map(subject));
  try {
    fx.storeMarks(marks);
    return { ...s, marks };
  } catch (err) {
    return { ...s, marks, status: `What is read could not be saved: ${said(err)}` };
  }
}

function keep(s: State, fx: Effects, kept: Marked[], status: string): State {
  try {
    fx.storeKept(kept);
    return { ...s, kept, status };
  } catch (err) {
    return { ...s, kept, status: `The marked ones could not be saved: ${said(err)}` };
  }
}

const SIGN_IN = 'Sign in first (pnpm tui login <site>): marking, copying, writing and images are kept with your name';

// Does something outside the screen (attempt) and, when it worked, reports it.
function attemptAndRecord(
  s: State,
  fx: Effects,
  action: ReaderAction['action'],
  list: Marked[],
  work: () => string,
): State {
  try {
    const status = work();
    fx.record(list.map((m) => actionOf(action, m)));
    return { ...s, status };
  } catch (err) {
    return { ...s, status: said(err) };
  }
}

// What a row is, for a report: an item on its own by its id ("i123"), as the read marks name it; a weekly storyline by the id the
// pages give it.
function subject(row: Row): Marked {
  const item = /^i(\d+)$/.exec(row.id);
  if (!item && row.keep) return row.keep;
  return {
    id: row.id,
    headline: row.title,
    desk: row.section ?? '',
    texts: { plain: '', markdown: '' },
    items: item ? itemIds([item[1]!]) : [],
  };
}

// Reports something that needs no sign-in (reading, opening, the minutes): with nobody signed in it is simply not reported.
function report(fx: Effects, action: ReaderAction['action'], list: Marked[]): void {
  if (fx.person && list.length > 0) fx.record(list.map((m) => actionOf(action, m)));
}

// `row`: what the link belongs to, to report that a source of it was opened; left out on the brief, which is of no one point.
function open(s: State, fx: Effects, url: string | null | undefined, row?: Row): State {
  if (!url) return { ...s, status: 'Nothing to open: it has no link' };
  return attempt(s, () => {
    fx.open(url);
    if (row?.id) report(fx, 'open', [subject(row)]);
    return `Opened ${url}`;
  });
}

const NOTHING_MARKED = 'Nothing is marked: M marks a point (Daily) or a storyline (Weekly)';

function writeMarked(s: State, fx: Effects, only?: 'weekly' | 'daily'): State {
  if (!fx.person) return { ...s, status: SIGN_IN };
  const list = only ? onlyKind(s.kept, only) : s.kept;
  if (list.length === 0) return { ...s, status: only ? `No ${only} one is marked` : NOTHING_MARKED };
  return attemptAndRecord(s, fx, 'download', list, () => {
    const file = fx.write(markedFileName(fx.today(), only), joinMarked(list, fx.today(), s.format));
    return `${list.length} marked written to ${file}`;
  });
}

const periodName = (p: Period): string => (p.first === p.last ? p.first : `${p.first} to ${p.last}`);

// Shift+Y copies the marked ones of the period on screen (the day of Daily, the week of Weekly), not what is left marked from before.
// While the screen is still loading there is no period, and all the marked are copied.
function copyMarked(s: State, period: Period | undefined, fx: Effects): State {
  if (!fx.person) return { ...s, status: SIGN_IN };
  if (s.kept.length === 0) return { ...s, status: NOTHING_MARKED };
  const list = period ? inPeriod(s.kept, period) : s.kept;
  if (list.length === 0)
    return {
      ...s,
      status: `None of the ${s.kept.length} marked is from ${periodName(period!)}; Shift+W writes them all`,
    };
  const left = s.kept.length - list.length;
  return attemptAndRecord(
    s,
    fx,
    'copy',
    list,
    () =>
      `${list.length} marked copied as ${formatName(s.format)} (by ${fx.copy(joinMarked(list, fx.today(), s.format))})${
        left > 0 ? `; ${left} from other days left out` : ''
      }`,
  );
}

function switchFormat(s: State, fx: Effects): State {
  const format: ExportFormat = s.format === 'plain' ? 'markdown' : 'plain';
  return attempt({ ...s, format }, () => (fx.storeFormat(format), `Copies and files are now ${formatName(format)}`));
}

function submit(s: State, asked: Prompt, size: Size, fx: Effects): State {
  const text = asked.text.trim();
  if (!text) return s;
  const regex = filterRegex(text);
  if (!regex) return { ...s, status: `"${text}" is not a regular expression` };
  const rows = derive(s, size).list.filter((r) => r.id && regex.test(r.title));
  const matched = rows.map((r) => r.id);
  // One action for the filter, not a read for each item: its target is the expression, its items the ones it took.
  report(fx, 'filter', [
    {
      id: text,
      headline: '',
      desk: '',
      texts: { plain: '', markdown: '' },
      items: [...new Set(rows.flatMap((r) => subject(r).items ?? []))],
    },
  ]);
  return {
    ...mark(s, fx, matched, true),
    hideRead: true,
    selected: 0,
    status: `${new Set(matched).size} items read and hidden (R shows them again)`,
  };
}

// Whether every one of these rows that can be read is: then the key that marks them takes the marks away.
function allRead(s: State, ids: string[]): boolean {
  const real = ids.filter(Boolean);
  return real.length > 0 && real.every((id) => s.marks.has(id));
}

// Where the sections of a list start: the rows whose section is not the one of the row before.
function sectionStarts(list: Row[]): number[] {
  return list.flatMap((r, i) => (r.section !== undefined && r.section !== list[i - 1]?.section ? [i] : []));
}

export function press(state: State, input: string, k: Partial<Key>, size: Size, fx: Effects): State {
  if (state.prompt) {
    const asked = state.prompt;
    if (k.escape) return { ...state, prompt: null };
    if (k.return) return submit({ ...state, prompt: null, status: '' }, asked, size, fx);
    if (k.backspace || k.delete) return { ...state, prompt: { ...asked, text: asked.text.slice(0, -1) } };
    if (input && !k.ctrl && !k.meta) return { ...state, prompt: { ...asked, text: asked.text + input } };
    return state;
  }
  const s: State = { ...state, status: '' };
  const is = (...keys: string[]) => !k.ctrl && !k.meta && keys.includes(input);
  if (s.mode === 'quit') {
    if (is('y', 'Y')) fx.quit();
    return { ...s, mode: 'list' };
  }
  if (s.mode === 'clear') {
    if (!is('y', 'Y')) return { ...s, mode: 'marked' };
    return keep({ ...s, mode: 'marked', scroll: 0 }, fx, [], 'Nothing is marked any more');
  }
  const d = derive(s, size);
  const back = k.escape || k.backspace || k.delete;

  if (s.mode === 'search' && s.search) {
    // The results of a web search, with eye-of-sauron's keys: move, open one, or save it to the minutes in place of the item's own link.
    const search = s.search;
    const leave: State = { ...s, mode: search.from, search: null };
    if (back || is('q', 'Q')) return leave;
    const results = search.results ?? [];
    if (k.upArrow || is('k')) return { ...s, search: { ...search, at: Math.max(0, search.at - 1) } };
    if (k.downArrow || is('j'))
      return { ...s, search: { ...search, at: Math.max(0, Math.min(results.length - 1, search.at + 1)) } };
    const result = results[search.at];
    if (!result) return s;
    if (k.return || is('o', 'O')) return open(s, fx, result.url);
    // As eye-of-sauron: the title and the link of the result, with the summary of the item it was searched for.
    if (is('s', 'S')) {
      const saved = attempt(leave, () => `Saved to ${fx.save(`${result.title}\n${search.summary}\n${result.url}`)}`);
      return saved.status.startsWith('Saved to ') ? saved : { ...s, status: saved.status };
    }
    return s;
  }
  if (s.mode !== 'list') {
    // A page of lines: an item's details, the brief, the help, the marked ones.
    const fits = d.lines.length <= d.pageSize;
    if (back || is('q', 'Q') || (k.return && (s.mode !== 'detail' || fits))) return { ...s, mode: 'list', scroll: 0 };
    if (k.upArrow || is('k')) return { ...s, scroll: Math.max(0, d.scroll - 1) };
    if (k.downArrow || is('j') || k.return) return { ...s, scroll: Math.min(d.lastScroll, d.scroll + 1) };
    if (k.pageUp) return { ...s, scroll: Math.max(0, d.scroll - d.pageSize) };
    if (k.pageDown || is(' ')) return { ...s, scroll: Math.min(d.lastScroll, d.scroll + d.pageSize) };
    if (is('F')) return switchFormat(s, fx);
    if (/^[1-9]$/.test(input) && !k.ctrl && !k.meta && s.mode !== 'marked') {
      if (d.cites.length === 0) return s;
      const url = d.cites[Number(input) - 1];
      return url === undefined
        ? { ...s, status: `There is no source ${input} on this page` }
        : open(s, fx, url, s.mode === 'detail' ? d.row : undefined);
    }
    if (s.mode === 'marked') {
      if (is('a', 'W')) return writeMarked(s, fx);
      if (is('w')) return writeMarked(s, fx, 'weekly');
      if (is('d')) return writeMarked(s, fx, 'daily');
      if (is('y', 'Y')) return copyMarked(s, d.data?.period, fx);
      if (is('x', 'X')) return s.kept.length > 0 ? { ...s, mode: 'clear' } : s;
      return s;
    }
    if (s.mode !== 'detail') return s;
    if (k.leftArrow) {
      const before = itemBefore(d.list, d.at);
      return before >= 0 ? { ...s, selected: before, scroll: 0 } : s;
    }
    if (k.rightArrow) return { ...s, selected: Math.min(d.list.length - 1, d.at + 1), scroll: 0 };
  } else {
    if (back) {
      if (s.stack.length > 1) return go(s, s.stack.slice(0, -1));
      return k.escape ? { ...s, mode: 'quit' } : s;
    }
    if (is('q', 'Q')) return { ...s, mode: 'quit' };
    if (k.tab) return go(s, [TABS[(tabOf(d.view) + (k.shift ? TABS.length - 1 : 1)) % TABS.length]!.view]);
    const tab = /^[1-9]$/.test(input) ? TABS[Number(input) - 1] : undefined;
    if (tab) return go(s, [tab.view]);
    // Up passes over headers and empty lines; going down, the cursor is put after them anyway (derive).
    if (k.upArrow || is('k')) {
      const before = itemBefore(d.list, d.at);
      return before >= 0 ? { ...s, selected: before } : s;
    }
    if (k.downArrow || is('j', 'n', 'N')) return { ...s, selected: Math.max(0, Math.min(d.list.length - 1, d.at + 1)) };
    if (k.leftArrow || k.pageUp) return { ...s, selected: Math.max(0, d.page - 1) * d.pageSize };
    if (k.rightArrow || k.pageDown) return d.page + 1 < d.pages ? { ...s, selected: (d.page + 1) * d.pageSize } : s;
    if (k.home) return { ...s, selected: 0 };
    if (k.end) return { ...s, selected: Math.max(0, d.list.length - 1) };
    if (is(']', '[')) {
      // As on the reading pages: to the first row of the next section, or of the one before.
      const starts = sectionStarts(d.list);
      if (starts.length === 0) return { ...s, status: 'This list has no sections' };
      const to = is(']') ? starts.find((i) => i > d.at) : starts.filter((i) => i < d.at).at(-1);
      if (to === undefined) return { ...s, status: is(']') ? 'This is the last section' : 'This is the first section' };
      return { ...s, selected: to, status: d.list[to]!.section! };
    }
    if (is(',', '<'))
      return d.data?.older ? go(s, [...s.stack.slice(0, -1), d.data.older]) : { ...s, status: 'Nothing before this' };
    if (is('.', '>'))
      return d.data?.newer ? go(s, [...s.stack.slice(0, -1), d.data.newer]) : { ...s, status: 'Nothing after this' };
    if (k.ctrl && input === 'r') return { ...s, reloads: s.reloads + 1 };
    if (is('r', 'R')) return { ...s, hideRead: !s.hideRead, selected: 0 };
    if (is('h', 'H', '?')) return { ...s, mode: 'help', scroll: 0 };
    if (is('f')) return { ...s, prompt: { kind: 'filter', text: '' } };
    if (is('F')) return switchFormat(s, fx);
    if (is('M')) return { ...s, mode: 'marked', scroll: 0 };
    if (is('W')) return writeMarked(s, fx);
    if (is('Y')) return copyMarked(s, d.data?.period, fx);
    if (is('b', 'B')) return d.data?.brief ? { ...s, mode: 'brief', scroll: 0 } : s;
    if (is('t', 'T') && d.view.tab === 'weekly') {
      const topics = [undefined, ...fx.topics];
      const topic = topics[(topics.indexOf(d.view.topic) + 1) % topics.length];
      if (topics.length === 1) return s;
      return go(s, [{ tab: 'weekly', date: 'latest', ...(topic ? { topic } : {}) }]);
    }
    if (is('c', 'C')) {
      // As eye-of-sauron's C: the whole cluster is read, and the cursor goes to the first row after it.
      const cluster = d.row?.cluster;
      if (!cluster)
        return {
          ...s,
          status:
            d.view.tab === 'weekly'
              ? 'This row is in no block: C reads a block of similar storylines, under a desk that has them'
              : 'C is for the items of a point (Daily) or a block of similar storylines (Weekly)',
        };
      // One part at a time: the main sources of the point, or the rest, whichever the cursor is on.
      const part = d.row?.part;
      const what =
        d.view.tab === 'weekly'
          ? 'storylines of this block'
          : `${part === 'main' ? 'main ' : part === 'more' ? 'more ' : ''}items of ${cluster}`;
      const members = d.list.flatMap((r, i) => (r.cluster === cluster && r.part === part ? [i] : []));
      const rows = members.map((i) => d.list[i]!);
      const ids = rows.map((r) => r.id);
      // On a point that is all read, C takes the marks away again, and the cursor stays to see it.
      if (allRead(s, ids)) {
        const unmarked = mark(s, fx, ids, false, rows);
        return { ...unmarked, status: unmarked.status || `${members.length} ${what} not read any more` };
      }
      const marked = mark(s, fx, ids, true, rows);
      const after = Math.min(d.list.length - 1, members.at(-1)! + 1);
      return {
        ...marked,
        selected: s.hideRead ? members[0]! : after,
        status: marked.status || `${members.length} ${what} read (C on them again takes that back)`,
      };
    }
    if (is('X', 'p')) {
      const rows = d.list.slice(d.page * d.pageSize, (d.page + 1) * d.pageSize);
      const ids = rows.map((r) => r.id);
      // On a page that is all read, X takes the marks away again.
      if (allRead(s, ids)) return { ...mark(s, fx, ids, false, rows), status: 'This page is not read any more' };
      const marked = mark(s, fx, ids, true, rows);
      // With the read hidden the next page comes up by itself.
      return !s.hideRead && d.page + 1 < d.pages ? { ...marked, selected: (d.page + 1) * d.pageSize } : marked;
    }
    if (k.return && d.row?.open) return go(s, [...s.stack, d.row.open]);
    if (k.return) {
      if (d.row?.id) report(fx, 'view', [subject(d.row)]);
      return d.row ? { ...s, mode: 'detail', scroll: 0 } : s;
    }
  }

  // On the list and on an item's page alike.
  const row = d.row;
  if (!row || row.gap) return s; // only when the list is nothing but headers
  if (is('o', 'O')) return open(s, fx, row.url ?? row.discussionUrl, row);
  if (is('d', 'D')) return open(s, fx, row.discussionUrl, row);
  if (is('x')) {
    const marked = mark(s, fx, [row.id], undefined, [row]);
    // On the list the cursor moves on, as in eye-of-sauron; with the read hidden, the next row comes to the cursor by itself.
    return s.mode === 'list' && !s.hideRead && row.id
      ? { ...marked, selected: Math.min(d.list.length - 1, d.at + 1) }
      : marked;
  }
  if (is('m', 'y', 'w')) {
    const item = row.keep;
    if (!item) return { ...s, status: 'Only a point (Daily) or a storyline (Weekly) can be marked, copied or written' };
    if (!fx.person) return { ...s, status: SIGN_IN };
    if (is('m')) {
      const kept = toggleMarked(s.kept, item);
      const on = kept.length > s.kept.length;
      fx.record([actionOf(on ? 'mark' : 'unmark', item)]);
      const marked = keep(
        s,
        fx,
        kept,
        `${on ? 'Marked' : 'No longer marked'}: ${item.headline} (${kept.length} marked)`,
      );
      // What is marked has been looked at: the item under the cursor becomes read too, and on the list the cursor moves on, as with x.
      // Taking the mark away leaves it read.
      if (!on) return marked;
      const read = mark(marked, fx, [row.id], true);
      return s.mode === 'list' && !s.hideRead && row.id
        ? { ...read, selected: Math.min(d.list.length - 1, d.at + 1) }
        : read;
    }
    const text = item.texts[s.format];
    if (is('y'))
      return attemptAndRecord(
        s,
        fx,
        'copy',
        [item],
        () => `Copied as ${formatName(s.format)} (by ${fx.copy(text)}): ${item.headline}`,
      );
    return attemptAndRecord(
      s,
      fx,
      'download',
      [item],
      () => `Written to ${fx.write(row.fileName ?? 'digest.md', text)}`,
    );
  }
  if (is('i', 'I')) {
    if (row.open) return { ...s, status: 'A country has no image: Enter opens its items' };
    if (s.drawing) return { ...s, status: 'Still drawing the last image…' };
    if (!fx.person) return { ...s, status: SIGN_IN };
    // The image is of the point or storyline; of an item on its own (Countries, Possibly new), of that item.
    fx.record([actionOf('card', row.keep ?? subject(row))]);
    const name = `${(row.fileName ?? markdownFileName(row.title)).replace(/\.md$/, '')}.png`;
    if (is('I')) {
      fx.edit(name, cardOf(row));
      return { ...s, drawing: true, status: `Editing the text of ${name}…` };
    }
    fx.image(name, cardHtml(cardOf(row)));
    return { ...s, drawing: true, status: `Drawing ${name}… (a few seconds)` };
  }
  if (is('/')) {
    if (row.open) return { ...s, status: 'A country has nothing to search for: Enter opens its items' };
    const query = row.title.replace(/\s+/g, ' ').trim().slice(0, SEARCH_CHARS);
    if (!query) return { ...s, status: 'Nothing to search for: it has no title' };
    fx.search(query);
    return {
      ...s,
      mode: 'search',
      search: { query, summary: row.summary, from: s.mode === 'detail' ? 'detail' : 'list', at: 0 },
    };
  }
  if (is('s', 'S') && row.id) {
    // What the notes file takes: the point or storyline as plain text with its sources; for an item on its own, its title, summary and link.
    const entry = row.keep?.texts.plain ?? `${row.title}\n${row.summary}\n${row.url ?? row.discussionUrl ?? ''}`;
    return attempt(s, () => {
      const status = `Saved to ${fx.save(entry)}`;
      report(fx, 'minutes', [row.keep ?? subject(row)]);
      return status;
    });
  }
  return s;
}
