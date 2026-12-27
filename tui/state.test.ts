import { expect, test } from 'vitest';
import type { Row } from './rows';
import { derive, drawn, found, initialState, press, requestKey, type Effects, type State } from './state';
import type { Loaded } from './views';

const size = { columns: 100, rows: 9 }; // five rows to a page

const row = (n: number, more: Partial<Row> = {}): Row => ({
  id: `i${n}`,
  tag: 'military.1',
  color: 'yellow',
  score: 5,
  title: n % 2 ? `Strike ${n}` : `Speech ${n}`,
  source: 'rss:feed',
  date: '2026-11-24',
  url: `https://example.org/${n}`,
  discussionUrl: null,
  summary: `Summary ${n}`,
  detail: Array.from({ length: 12 }, (_, i) => ({ text: `line ${i} of ${n}` })),
  ...more,
});

function setup(
  rows: Row[] = Array.from({ length: 12 }, (_, i) => row(i + 1)),
  more: Partial<Loaded> = {},
  stack?: State['stack'], // the screen it starts on: Daily when not given
) {
  const done: string[] = [];
  const recorded: string[] = []; // what was reported to the API: "mark day:2026-11-24:p1 [1,2]"
  const fx: Effects = {
    open: (url) => {
      if (!url.startsWith('http')) throw new Error('not a web link');
      done.push(`open ${url}`);
    },
    save: (text) => (done.push(`save ${text.split('\n')[0]}`), '/minutes/2026-48/own.md'),
    copy: (text) => (done.push(`copy ${text.split('\n')[0]}`), 'xclip'),
    write: (name, text) => (done.push(`write ${name}: ${text.split('\n')[0]}`), `/downloads/${name}`),
    image: (name, html) => void done.push(`image ${name}: ${/<h1[^>]*>(.*?)<\/h1>/.exec(html)?.[1]}`),
    edit: (name, card) => void done.push(`edit ${name}: ${card.headline}`),
    search: (query) => void done.push(`search ${query}`),
    storeMarks: (marks) => void done.push(`marks ${[...marks.keys()].join(',')}`),
    storeKept: (kept) => void done.push(`kept ${kept.map((m) => m.id).join(',')}`),
    storeFormat: (format) => void done.push(`format ${format}`),
    person: 'ana@x.test',
    record: (actions) => void recorded.push(...actions.map((a) => `${a.action} ${a.target} [${a.items.join(',')}]`)),
    quit: () => void done.push('quit'),
    today: () => '2026-11-25',
    topics: ['ai'],
  };
  const start = { ...initialState(new Map()), ...(stack ? { stack } : {}) };
  const data: Loaded = {
    heading: 'Daily',
    period: { first: '2026-11-24', last: '2026-11-24' },
    rows,
    brief: { lines: [{ text: 'In brief.' }], cites: [] },
    older: null,
    newer: null,
    ...more,
  };
  let state: State = { ...start, result: { key: requestKey(start), data } };
  // Several keys with no redraw between them: each sees the state the one before left.
  const keys = (...pressed: (string | Parameters<typeof press>[2])[]) => {
    for (const p of pressed)
      state = typeof p === 'string' ? press(state, p, {}, size, fx) : press(state, '', p, size, fx);
    return state;
  };
  // What the API answers to the screen now asked for.
  const answer = (rows: Row[]) => (state = { ...state, result: { key: requestKey(state), data: { ...data, rows } } });
  // The image asked for with I is done, as main.tsx tells the state.
  const finish = (status: string) => (state = drawn(state, status));
  // The web search asked for with / answers, as main.tsx tells the state.
  const results = (query: string, got: Parameters<typeof found>[2]) => (state = found(state, query, got));
  return { keys, answer, done, recorded, finish, results, fx, state: () => state, view: () => derive(state, size) };
}

const down = { downArrow: true };

test('keys that arrive together each act on what the one before did', () => {
  const { keys, view, done } = setup();
  const state = keys(down, down, 'x');
  expect([...state.marks.keys()]).toEqual(['i3']);
  expect(view().at).toBe(3); // the cursor moved on, as in eye-of-sauron
  expect(done).toEqual(['marks i3']);
});

test('x on a marked item takes the mark away', () => {
  const { keys } = setup();
  expect(keys('x', { upArrow: true }, 'x').marks.size).toBe(0);
});

test('the arrows move within the list and by page; X marks the page and goes to the next', () => {
  const { keys, view } = setup();
  keys({ rightArrow: true });
  expect(view()).toMatchObject({ at: 5, page: 1, pages: 3 });
  keys({ rightArrow: true }, { rightArrow: true }, down, down, down);
  expect(view()).toMatchObject({ at: 11, page: 2 }); // the last row: no further
  const state = keys({ leftArrow: true }, 'X');
  expect([...state.marks.keys()]).toEqual(['i6', 'i7', 'i8', 'i9', 'i10']);
  expect(view().at).toBe(10);
});

test('R hides what is marked, and then a mark brings the next row to the cursor', () => {
  const { keys, view } = setup();
  keys('x', 'r');
  expect(
    view()
      .list.map((r) => r.id)
      .slice(0, 2),
  ).toEqual(['i2', 'i3']);
  keys('x');
  expect(view()).toMatchObject({ at: 0, row: { id: 'i3' }, read: 2 });
});

test('F marks and hides the items whose title matches, and refuses what is not a regular expression', () => {
  const { keys, view } = setup();
  let state = keys('f', 's', 'p', 'e', 'e', 'x', { backspace: true }, 'c', 'h', { return: true });
  expect(state.prompt).toBeNull();
  expect(state.marks.size).toBe(6);
  expect(view().list.every((r) => r.title.startsWith('Strike'))).toBe(true);
  expect(state.status).toBe('6 items read and hidden (R shows them again)');
  state = keys('f', '(', { return: true });
  expect(state.status).toBe('"(" is not a regular expression');
});

test('while a prompt is open the keys are text, and Escape leaves it', () => {
  const { keys } = setup();
  expect(keys('f', 'q', 'x', '1').prompt).toEqual({ kind: 'filter', text: 'qx1' });
  const state = keys({ escape: true });
  expect(state).toMatchObject({ prompt: null, mode: 'list' });
  expect(state.marks.size).toBe(0);
});

test('Enter opens the page of an item; there the arrows scroll and change item, x marks it read without moving, Escape goes back', () => {
  const { keys, view } = setup();
  expect(keys(down, { return: true }).mode).toBe('detail');
  expect(view().lines).toHaveLength(12);
  keys(down, down);
  expect(view().scroll).toBe(2);
  keys(...Array.from({ length: 20 }, () => down));
  expect(view().scroll).toBe(7); // twelve lines, five to a page
  keys({ rightArrow: true });
  expect(view()).toMatchObject({ at: 2, scroll: 0 });
  expect([...keys('x').marks.keys()]).toEqual(['i3']);
  expect(view().at).toBe(2);
  expect(keys({ escape: true }).mode).toBe('list');
  expect(view().at).toBe(2);
});

test('o opens the link, or the discussion when there is no other; s saves; a link that is not one is refused', () => {
  const { keys, done } = setup([
    row(1),
    row(2, { url: null, discussionUrl: 'https://reddit.com/2' }),
    row(3, { url: null }),
    row(4, { url: 'javascript:alert(1)' }),
  ]);
  keys('o', down, 'o', 's');
  expect(done).toEqual(['open https://example.org/1', 'open https://reddit.com/2', 'save Speech 2']);
  expect(keys(down, 'o').status).toBe('Nothing to open: it has no link');
  expect(keys(down, 'o').status).toBe('not a web link');
});

test('Enter on a country opens its items, Backspace comes back, and a country cannot be marked', () => {
  const { keys, answer, view } = setup([row(1, { id: '', open: { tab: 'country', code: 'IRN', days: 7 } })]);
  expect(keys('x').marks.size).toBe(0);
  let state = keys({ return: true });
  expect(state.stack.at(-1)).toEqual({ tab: 'country', code: 'IRN', days: 7 });
  expect(view().loading).toBe(true);
  answer([row(7)]);
  expect(view().row?.id).toBe('i7');
  state = keys({ backspace: true });
  expect(state.stack).toHaveLength(1);
});

test('the digits and Tab change screen, and T the topic of the weekly', () => {
  const { keys } = setup();
  expect(keys('3').stack).toEqual([{ tab: 'countries', days: 7 }]);
  expect(keys({ tab: true }).stack).toEqual([{ tab: 'new', days: 7 }]);
  expect(keys({ tab: true, shift: true }, { tab: true, shift: true }).stack).toEqual([
    { tab: 'weekly', date: 'latest' },
  ]);
  expect(keys('t').stack).toEqual([{ tab: 'weekly', date: 'latest', topic: 'ai' }]);
  expect(keys('t').stack).toEqual([{ tab: 'weekly', date: 'latest' }]);
  expect(keys('5').stack).toEqual([{ tab: 'weekly', date: 'latest' }]); // there is no fifth screen
});

test(', and . go to the day before and after, when there is one', () => {
  const { keys } = setup(undefined, { older: { tab: 'daily', date: '2026-11-23' } });
  expect(keys('.').status).toBe('Nothing after this');
  expect(keys(',').stack).toEqual([{ tab: 'daily', date: '2026-11-23' }]);
});

test('q asks before quitting, and only y quits', () => {
  const { keys, done } = setup();
  expect(keys('q').mode).toBe('quit');
  expect(keys('n').mode).toBe('list');
  expect(done).toEqual([]);
  keys('q', 'y');
  expect(done).toEqual(['quit']);
});

test('Ctrl+R asks for the same screen again; b opens the brief and h the help', () => {
  const { keys, view } = setup();
  const before = requestKey(keys());
  expect(requestKey(press(keys(), 'r', { ctrl: true }, size, {} as Effects))).not.toBe(before);
  expect(keys('b').mode).toBe('brief');
  expect(view().lines.map((l) => l.text)).toEqual(['In brief.']);
  expect(keys({ return: true }, 'h').mode).toBe('help');
  expect(view().lines[0]!.text).toBe('Keys');
});

test('C marks every item of the point under the cursor, wherever in it the cursor is, and goes to the next point', () => {
  const points = ['a.1', 'a.1', 'a.2', 'a.2', 'a.2', 'b.1', 'b.1'];
  const { keys, view, done } = setup(points.map((cluster, i) => row(i + 1, { cluster, tag: cluster })));
  let state = keys(down, down, down, 'c');
  expect([...state.marks.keys()]).toEqual(['i3', 'i4', 'i5']);
  expect(view().row?.id).toBe('i6');
  expect(done).toEqual(['marks i3,i4,i5']); // one write for the cluster
  expect(state.status).toBe('3 items of a.2 read (C on them again takes that back)');
  state = keys('c');
  expect(state.marks.size).toBe(5); // b.1
  expect(view().row?.id).toBe('i7'); // the last row: nowhere further
});

test('on Weekly, C marks the whole block of similar storylines under the cursor and goes to the next block', () => {
  const blocks = ['military/0', 'military/0', 'military/1', 'military/1', undefined];
  const { keys, view } = setup(
    blocks.map((cluster, i) => row(i + 1, cluster ? { cluster } : {})),
    {},
    [{ tab: 'weekly', date: 'latest' }],
  );
  let state = keys(down, 'c');
  expect([...state.marks.keys()]).toEqual(['i1', 'i2']);
  expect(view().row?.id).toBe('i3');
  expect(state.status).toBe('2 storylines of this block read (C on them again takes that back)');
  state = keys('c', 'c');
  expect(state.marks.size).toBe(4); // the row in no block is not marked
  expect(state.status).toBe(
    'This row is in no block: C reads a block of similar storylines, under a desk that has them',
  );
});

test('the cursor never rests on a header or an empty line: up, down, x, the page keys and C pass over them', () => {
  const head = (title: string) => ({ ...row(0), id: '', title, gap: true as const });
  const rows = [
    head('── Top ──'),
    row(1),
    head(''),
    head('── Block 1 ──'),
    row(2, { cluster: 'a/0' }),
    row(3, { cluster: 'a/0' }),
    head('── Block 2 ──'),
    row(4, { cluster: 'a/1' }),
  ];
  const { keys, view } = setup(rows, {}, [{ tab: 'weekly', date: 'latest' }]);
  expect(view()).toMatchObject({ row: { id: 'i1' }, items: 4, position: 1 }); // it starts under the first header
  keys(down);
  expect(view()).toMatchObject({ row: { id: 'i2' }, position: 2 }); // over the empty line and the header
  keys({ upArrow: true });
  expect(view().row?.id).toBe('i1');
  keys({ upArrow: true });
  expect(view().row?.id).toBe('i1'); // nothing above but a header
  keys('x'); // read, and on to the next row
  expect(view().row?.id).toBe('i2');
  keys('c'); // the block read, and on to the next block
  expect(view().row?.id).toBe('i4');
  keys({ return: true }, { leftArrow: true }); // on an item's page, the item before
  expect(view().row?.id).toBe('i3');
  keys({ escape: true }, { end: true });
  expect(view().row?.id).toBe('i4');
});

test('with the read hidden, a header goes with its rows and the empty line with what was above it', () => {
  const head = (title: string) => ({ ...row(0), id: '', title, gap: true as const });
  const { keys, view } = setup([
    head('── Top ──'),
    row(1),
    head(''),
    head('── Block 1 ──'),
    row(2),
    head('── Block 2 ──'),
    row(3),
  ]);
  keys('x', 'r'); // the only top row is read, and the read are hidden
  expect(view().list.map((r) => r.title)).toEqual(['── Block 1 ──', 'Speech 2', '── Block 2 ──', 'Strike 3']);
  keys('x');
  expect(view().list.map((r) => r.title)).toEqual(['── Block 2 ──', 'Strike 3']);
});

test('with the marked hidden, C leaves the cursor on the next point; where rows are not in points it says so', () => {
  const points = ['a.1', 'a.1', 'a.2', 'b.1'];
  const { keys, view } = setup(points.map((cluster, i) => row(i + 1, { cluster })));
  keys('r', 'c');
  expect(view()).toMatchObject({ at: 0, row: { id: 'i3' } });
  const plain = setup();
  const state = plain.keys('c');
  expect(state.marks.size).toBe(0);
  expect(state.status).toBe('C is for the items of a point (Daily) or a block of similar storylines (Weekly)');
});

const kept = (n: number, desk = 'Military', id = `day:2026-11-24:p${n}`) => ({
  id,
  headline: `Point ${n}`,
  desk,
  texts: { plain: `Point ${n}\nplain`, markdown: `### Point ${n}\nmarkdown` },
});
// Daily rows: two items of point 1 (Military), one of point 2 (Military), one of point 3 (AI).
const card = (n: number) => ({
  headline: `Point ${n}`,
  text: 'Text.',
  sources: [],
});
const pointRows = () => [
  row(1, { keep: kept(1), card: card(1), section: 'Military', fileName: 'point-1.md' }),
  row(2, { keep: kept(1), card: card(1), section: 'Military', fileName: 'point-1.md' }),
  row(3, { keep: kept(2), card: card(2), section: 'Military', fileName: 'point-2.md' }),
  row(4, { keep: kept(3, 'AI'), card: card(3), section: 'AI', fileName: 'point-3.md' }),
];

test('m marks the point of an item for the export, the item as read, and moves on; again takes the mark away, and the item stays read', () => {
  const { keys, view, done } = setup(pointRows());
  let state = keys('m');
  expect(state.kept.map((m) => m.id)).toEqual(['day:2026-11-24:p1']);
  expect([...state.marks.keys()]).toEqual(['i1']);
  expect(state.status).toBe('Marked: Point 1 (1 marked)');
  expect(view().at).toBe(1); // the cursor moved on, as with x
  state = keys('m'); // the other item of the same point: the point was marked, so this takes the mark away, and the cursor stays
  expect(state.kept).toEqual([]);
  expect([...state.marks.keys()]).toEqual(['i1']);
  expect(state.status).toBe('No longer marked: Point 1 (0 marked)');
  expect(view().at).toBe(1);
  expect(done).toEqual(['kept day:2026-11-24:p1', 'marks i1', 'kept ']);
});

test("m on the last row and on an item's page marks without moving", () => {
  const { keys, view } = setup(pointRows());
  keys(down, down, down, 'm');
  expect(view().at).toBe(3);
  keys({ escape: true }, 'm'); // takes it away
  const state = keys({ upArrow: true }, { return: true }, 'm');
  expect(state.mode).toBe('detail');
  expect(view().row?.id).toBe('i3');
});

test('with the read hidden, m marks and the next row comes to the cursor by itself', () => {
  const { keys, view } = setup(pointRows());
  const state = keys('r', 'm');
  expect([...state.marks.keys()]).toEqual(['i1']);
  expect(view().at).toBe(0);
  expect(view().row?.id).toBe('i2');
});

test('y copies and w writes the point under the cursor, in the format chosen; Shift+F changes the format', () => {
  const { keys, done } = setup(pointRows());
  expect(keys('y').status).toBe('Copied as plain text (by xclip): Point 1');
  expect(keys('F').status).toBe('Copies and files are now markdown');
  expect(keys('w').status).toBe('Written to /downloads/point-1.md');
  keys({ return: true }, 'y'); // on the page of the item too
  expect(done).toEqual(['copy Point 1', 'format markdown', 'write point-1.md: ### Point 1', 'copy ### Point 1']);
});

test('Shift+W writes all the marked as one file, grouped by threat, and Shift+Y copies it; with nothing marked they say so', () => {
  const { keys, done } = setup(pointRows());
  expect(keys('W').status).toBe('Nothing is marked: M marks a point (Daily) or a storyline (Weekly)');
  expect(keys('Y').status).toBe('Nothing is marked: M marks a point (Daily) or a storyline (Weekly)');
  keys(down, down, down, 'm', { upArrow: true }, 'm'); // the AI point, then a Military one
  expect(keys('W').status).toBe('2 marked written to /downloads/sentinel-marked-2026-11-25.md');
  expect(keys('Y').status).toBe('2 marked copied as plain text (by xclip)');
  expect(done.slice(4)).toEqual(['write sentinel-marked-2026-11-25.md: # Marked items', 'copy # Marked items']); // after the two marks and their two reads
});

test('Shift+Y copies only the marked of the day or week on screen; the ones from other days are left out, or it says so', () => {
  const lastWeek = kept(8, 'Nuclear', 'day:2026-11-17:p8');
  const thisWeek = kept(9, 'Nuclear', '/digest/week/2026-11-28:nuclear.1');
  const { keys, done } = setup([...pointRows(), row(5, { keep: lastWeek }), row(6, { keep: thisWeek })]);
  keys(down, down, down, down, 'm'); // the point of last week (the cursor moves on, to the weekly one)
  expect(keys('Y').status).toBe('None of the 1 marked is from 2026-11-24; Shift+W writes them all');
  keys('m', { upArrow: true }, { upArrow: true }, 'm'); // the weekly one, then the AI point of the day
  expect(keys('Y').status).toBe('1 marked copied as plain text (by xclip); 2 from other days left out');
  expect(done.at(-1)).toBe('copy # Marked items');
  // On a Weekly screen the period is the week: the day's point and the week's storyline are both in it
  const week = setup([...pointRows(), row(5, { keep: lastWeek }), row(6, { keep: thisWeek })], {
    heading: 'Weekly',
    period: { first: '2026-11-22', last: '2026-11-28' },
  });
  week.keys(down, down, down, down, 'm', 'm', { upArrow: true }, { upArrow: true }, 'm'); // last week's point, the weekly one, the AI point
  expect(week.keys('Y').status).toBe('2 marked copied as plain text (by xclip); 1 from other days left out');
});

test('Shift+M lists the marked by threat; there w and d write the weekly or the daily ones only, and x clears after asking', () => {
  const weeklyOne = kept(9, 'Nuclear', '/digest/week/2026-11-24:nuclear.1');
  const { keys, view, done } = setup([...pointRows(), row(5, { keep: weeklyOne })]);
  keys('m', down, down, 'm', 'm'); // point 1, then the AI point, then the weekly one: each m moves the cursor on
  expect(keys('M').mode).toBe('marked');
  expect(view().lines.map((l) => l.text)).toEqual([
    'Marked: 3 (1 weekly · 2 daily) · written as plain text',
    '',
    'AI',
    '  Point 3',
    '',
    'Military',
    '  Point 1',
    '',
    'Nuclear',
    '  Point 9',
  ]);
  expect(keys('w').status).toBe('1 marked written to /downloads/sentinel-marked-weekly-2026-11-25.md');
  expect(keys('d').status).toBe('2 marked written to /downloads/sentinel-marked-daily-2026-11-25.md');
  expect(keys('a').status).toBe('3 marked written to /downloads/sentinel-marked-2026-11-25.md');
  expect(keys('x').mode).toBe('clear');
  expect(keys('n').kept).toHaveLength(3);
  const state = keys('x', 'y');
  expect(state).toMatchObject({ kept: [], mode: 'marked', status: 'Nothing is marked any more' });
  expect(done.at(-1)).toBe('kept ');
});

test('a row that is not a point or a storyline cannot be marked for the export, copied or written', () => {
  const { keys, done } = setup();
  const state = keys('m', 'y', 'w');
  expect(state.kept).toEqual([]);
  expect(state.status).toBe('Only a point (Daily) or a storyline (Weekly) can be marked, copied or written');
  expect(done).toEqual([]);
});

test('] and [ go to the first row of the next and of the previous section, and say where they are', () => {
  const { keys, view } = setup(pointRows());
  expect(keys(down, ']').status).toBe('AI');
  expect(view().at).toBe(3);
  expect(keys(']').status).toBe('This is the last section');
  expect(keys('[').status).toBe('Military');
  expect(view().at).toBe(0);
  expect(keys('[').status).toBe('This is the first section');
  expect(setup().keys(']').status).toBe('This list has no sections');
});

test('s appends the point as plain text to the minutes, whatever the format chosen', () => {
  const { keys, done } = setup(pointRows());
  keys('F', 's');
  expect(done).toEqual(['format markdown', 'save Point 1']);
});

test('on a page the digits open the source a numbered marker stands for, and say when there is none', () => {
  const { keys, done } = setup([row(1, { cites: ['https://example.org/a', ''] })]);
  keys({ return: true }, '1');
  expect(keys('2').status).toBe('Nothing to open: it has no link');
  expect(keys('3').status).toBe('There is no source 3 on this page');
  expect(done).toEqual(['open https://example.org/a']);
  // On the list the digits change screen, as before.
  expect(keys({ escape: true }, '2').stack).toEqual([{ tab: 'weekly', date: 'latest' }]);
});

test('C on a point that is all read takes the marks away, and so does X on a page that is all read', () => {
  const points = ['a.1', 'a.1', 'a.2', 'a.2', 'a.2', 'b.1', 'b.1'];
  const { keys, view } = setup(points.map((cluster, i) => row(i + 1, { cluster })));
  keys(down, down, 'c'); // a.2 read, the cursor on b.1
  let state = keys({ upArrow: true }, 'c'); // back on a.2
  expect(state.marks.size).toBe(0);
  expect(state.status).toBe('3 items of a.2 not read any more');
  expect(view().row?.id).toBe('i5'); // the cursor stays
  keys('x'); // one of a.2 read: C reads the rest, it does not take that one away
  expect([...keys({ upArrow: true }, 'c').marks.keys()].sort()).toEqual(['i3', 'i4', 'i5']);
  state = keys({ home: true }, 'X');
  expect(state.marks.size).toBe(5); // the first page: five rows
  state = keys({ home: true }, 'X');
  expect(state.marks.size).toBe(0);
  expect(state.status).toBe('This page is not read any more');
});

test('C takes one part of a point at a time: its main items, then on a + row the rest', () => {
  const parts = ['main', 'main', 'main', 'more', 'more', 'main'] as const;
  const { keys, view } = setup(parts.map((part, i) => row(i + 1, { cluster: i < 5 ? 'a.1' : 'a.2', part })));
  let state = keys(down, 'c');
  expect([...state.marks.keys()]).toEqual(['i1', 'i2', 'i3']);
  expect(state.status).toBe('3 main items of a.1 read (C on them again takes that back)');
  expect(view().row?.id).toBe('i4'); // the first of the rest
  state = keys('c');
  expect(state.marks.size).toBe(5);
  expect(state.status).toBe('2 more items of a.1 read (C on them again takes that back)');
  expect(view().row?.id).toBe('i6'); // the next point
  state = keys({ upArrow: true }, 'c'); // back on the rest: only that part is taken back
  expect([...state.marks.keys()]).toEqual(['i1', 'i2', 'i3']);
  expect(state.status).toBe('2 more items of a.1 not read any more');
});

test('i writes the point under the cursor as an image, named after it; an item alone is drawn as itself; a country is not', () => {
  const { keys, done, finish } = setup([...pointRows(), row(5)]);
  let state = keys('i');
  expect(state.status).toBe('Drawing point-1.png… (a few seconds)');
  expect(state.drawing).toBe(true);
  expect(keys(down, 'i').status).toBe('Still drawing the last image…'); // one at a time
  state = finish('Image written to /downloads/point-1.png and copied (by wl-copy)');
  expect(state).toMatchObject({
    drawing: false,
    status: 'Image written to /downloads/point-1.png and copied (by wl-copy)',
  });
  keys({ return: true }, 'i'); // the other item of the same point, on its page
  finish('done');
  keys({ escape: true }, down, down, down, 'i'); // an item that is not of a point: its own title, cut to a file name
  expect(done).toEqual(['image point-1.png: Point 1', 'image point-1.png: Point 1', 'image strike-5.png: Strike 5']);
  const country = setup([row(1, { id: '', open: { tab: 'country', code: 'FR', days: 7 } })]);
  expect(country.keys('i').status).toBe('A country has no image: Enter opens its items');
});

test('Shift+I hands the card to the editor first, and holds I until the drawing is done', () => {
  const { keys, done, finish } = setup([...pointRows(), row(5)]);
  let state = keys('I');
  expect(state).toMatchObject({ drawing: true, status: 'Editing the text of point-1.png…' });
  expect(keys('i').status).toBe('Still drawing the last image…');
  expect(keys('I').status).toBe('Still drawing the last image…');
  state = finish('Image written to /downloads/point-1.png and copied (by wl-copy)');
  expect(state.drawing).toBe(false);
  keys(down, down, down, down, 'I'); // an item on its own: itself
  expect(done).toEqual(['edit point-1.png: Point 1', 'edit strike-5.png: Strike 5']);
  const country = setup([row(1, { id: '', open: { tab: 'country', code: 'FR', days: 7 } })]);
  expect(country.keys('I').status).toBe('A country has no image: Enter opens its items');
});

const hits = [
  { title: 'Reuters on the strike', url: 'https://www.reuters.com/a', host: 'reuters.com', description: '' },
  { title: 'AP on the strike', url: 'https://apnews.com/b', host: 'apnews.com', description: '' },
];

test('/ searches the web for the title of the row, and the results are a list to move in and open', () => {
  const t = setup();
  t.keys('/');
  expect(t.done).toEqual(['search Strike 1']);
  expect(t.state()).toMatchObject({ mode: 'search', search: { query: 'Strike 1', from: 'list', at: 0 } });
  t.keys(down, 'o'); // nothing to move in or open while it searches
  expect(t.done).toEqual(['search Strike 1']);
  t.results('Another search', hits); // an answer to a search that is not this one
  expect(t.state().search?.results).toBeUndefined();
  t.results('Strike 1', hits);
  t.keys(down, down, { return: true });
  expect(t.state().search?.at).toBe(1);
  t.keys({ upArrow: true }, 'o');
  expect(t.done).toEqual(['search Strike 1', 'open https://apnews.com/b', 'open https://www.reuters.com/a']);
  expect(t.keys({ escape: true })).toMatchObject({ mode: 'list', search: null });
  expect(t.view().at).toBe(0); // the cursor of the list did not move
});

test('S on a result saves its title and link with the summary of the item, and goes back to where / was pressed', () => {
  const t = setup();
  const saved: string[] = [];
  t.keys(down, { return: true }, '/');
  expect(t.state()).toMatchObject({ mode: 'search', search: { query: 'Speech 2', from: 'detail' } });
  t.results('Speech 2', hits);
  const before = t.state();
  const after = press(before, 's', {}, size, {
    ...({} as Effects),
    save: (text) => (saved.push(text), '/minutes/2026-48/own.md'),
  });
  expect(saved).toEqual(['Reuters on the strike\nSummary 2\nhttps://www.reuters.com/a']);
  expect(after).toMatchObject({ mode: 'detail', search: null, status: 'Saved to /minutes/2026-48/own.md' });
  // A save that fails says why, and the results stay on screen.
  const failed = press(before, 's', {}, size, {
    ...({} as Effects),
    save: () => {
      throw new Error('MINUTES_FOLDER is not set');
    },
  });
  expect(failed).toMatchObject({ mode: 'search', status: 'MINUTES_FOLDER is not set' });
  expect(failed.search?.results).toHaveLength(2);
});

test('a search that fails says why, and a country has nothing to search for', () => {
  const t = setup();
  t.keys('/');
  t.results('Strike 1', '403: this needs the analyst role');
  expect(t.state().search?.error).toBe('403: this needs the analyst role');
  expect(t.keys('s', { return: true })).toMatchObject({ mode: 'search' });
  expect(t.keys({ backspace: true })).toMatchObject({ mode: 'list', search: null });
  const c = setup([row(1, { id: '', open: { tab: 'country', code: 'IRN', days: 7 } })]);
  expect(c.keys('/').status).toContain('nothing to search for');
  expect(c.done).toEqual([]);
});

test('marking, copying, writing and drawing are each reported, with the items behind the point; taking a mark away is too', () => {
  const rows = [row(1, { keep: { ...kept(1), items: [1, 2] }, card: card(1), fileName: 'point-1.md' }), row(5)];
  const { keys, recorded } = setup(rows);
  keys('m', { upArrow: true }, 'y', 'w', 'i');
  expect(recorded).toEqual([
    'mark day:2026-11-24:p1 [1,2]',
    'copy day:2026-11-24:p1 [1,2]',
    'download day:2026-11-24:p1 [1,2]',
    'card day:2026-11-24:p1 [1,2]',
  ]);
  recorded.length = 0;
  keys('W', 'Y', 'm'); // all the marked as one file, the marked of the day copied, and the mark taken away
  expect(recorded).toEqual([
    'download day:2026-11-24:p1 [1,2]',
    'copy day:2026-11-24:p1 [1,2]',
    'unmark day:2026-11-24:p1 [1,2]',
  ]);
});

test('an image of an item on its own is reported as that item', () => {
  const { keys, recorded } = setup([row(5)]);
  keys('i');
  expect(recorded).toEqual(['card i5 [5]']);
});

test('a copy or a file that could not be made is not reported', () => {
  const { keys, recorded, fx } = setup(pointRows());
  fx.copy = () => {
    throw new Error('no clipboard');
  };
  expect(keys('y').status).toBe('no clipboard');
  expect(recorded).toEqual([]);
});

test('with nobody signed in, nothing can be marked, copied, written or drawn, and nothing is reported', () => {
  const { keys, done, recorded, fx } = setup(pointRows());
  fx.person = null;
  for (const key of ['m', 'y', 'w', 'i', 'I', 'W', 'Y']) {
    const state = keys(key);
    expect(state.status).toMatch(/^Sign in first \(pnpm tui login <site>\)/);
    expect(state.kept).toEqual([]);
    expect(state.drawing).toBe(false);
  }
  expect(done).toEqual([]);
  expect(recorded).toEqual([]);
  expect([...keys('x').marks.keys()]).toEqual(['i1']); // reading needs nobody
});

test('s is reported as the point it wrote to the minutes, or as the item on its own; signed out it still writes, and reports nothing', () => {
  const { keys, done, recorded, fx } = setup([row(1, { keep: { ...kept(1), items: [1, 2] } }), row(5)]);
  keys('s', down, 's');
  expect(recorded).toEqual(['minutes day:2026-11-24:p1 [1,2]', 'minutes i5 [5]']);
  recorded.length = 0;
  fx.person = null;
  expect(keys('s').status).toBe('Saved to /minutes/2026-48/own.md');
  expect(done).toHaveLength(3);
  expect(recorded).toEqual([]);
});

test('x, C and Shift+X report what became read and what stopped being read, each item once; m reports the mark only', () => {
  const { keys, recorded } = setup(pointRows().map((r) => ({ ...r, cluster: r.keep!.id })));
  keys('x'); // the first item
  expect(recorded).toEqual(['read i1 [1]']);
  recorded.length = 0;
  keys({ upArrow: true }, 'c'); // its point: the first is read already, so only the second is new
  expect(recorded).toEqual(['read i2 [2]']);
  recorded.length = 0;
  keys('X'); // the page: the two that were left
  expect(recorded).toEqual(['read i3 [3]', 'read i4 [4]']);
  recorded.length = 0;
  keys('X'); // all read: taken back
  expect(recorded).toEqual(['unread i1 [1]', 'unread i2 [2]', 'unread i3 [3]', 'unread i4 [4]']);
  recorded.length = 0;
  keys('m'); // marks the point for the export, and reads the item: only the mark is reported
  expect(recorded).toEqual(['mark day:2026-11-24:p2 []']); // the cursor was left on the third row by C
});

test('with nobody signed in, reading works and is not reported', () => {
  const { keys, recorded, fx } = setup();
  fx.person = null;
  expect(keys('x', 'X').marks.size).toBe(5);
  expect(recorded).toEqual([]);
});

test('a filter is reported once, as the expression typed and the items it took; one that is not an expression is not', () => {
  const { keys, recorded } = setup();
  keys('f', ...'strike', { return: true });
  expect(recorded).toEqual(['filter strike [1,3,5,7,9,11]']);
  recorded.length = 0;
  keys('f', ...'(', { return: true });
  expect(recorded).toEqual([]);
});

test('opening a source and opening an item’s page are reported; a row with no link, and a source of the brief, are not', () => {
  const { keys, recorded } = setup([row(1), row(2, { url: null })]);
  keys('o', { return: true }); // the source, then the item's page
  expect(recorded).toEqual(['open i1 [1]', 'view i1 [1]']);
  recorded.length = 0;
  keys({ escape: true }, down, 'o'); // nothing to open
  expect(recorded).toEqual([]);
  const cited = setup([row(1, { cites: ['https://example.org/a'] })], {
    brief: { lines: [], cites: ['https://example.org/b'] },
  });
  cited.keys({ return: true }, '1'); // a numbered source on the item's page
  expect(cited.recorded).toEqual(['view i1 [1]', 'open i1 [1]']);
  cited.recorded.length = 0;
  cited.keys({ escape: true }, 'b', '1'); // a numbered source of the brief: opened, and of no one item
  expect(cited.done.at(-1)).toBe('open https://example.org/b');
  expect(cited.recorded).toEqual([]);
});
