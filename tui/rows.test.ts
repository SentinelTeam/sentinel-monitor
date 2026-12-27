import { expect, test } from 'vitest';
import { digest, iran, map, possiblyNew, weekly } from './fixtures';
import {
  countryItemRows,
  countryRows,
  dailyBrief,
  dailyRows,
  filterRegex,
  head,
  possiblyNewRows,
  weeklyBrief,
  weeklyRows,
  wrapLines,
} from './rows';

const text = (lines: { text: string }[]) => lines.map((l) => l.text).join('\n');

// The storylines of the Weekly screen, without the headers and the empty line.
const weeklyLines = (w: Parameters<typeof weeklyRows>[0]) => weeklyRows(w).filter((r) => !r.gap);

test('the daily digest lists each item once, in the order of the report, under its first point', () => {
  const rows = dailyRows(digest);
  expect(rows.map((r) => [r.id, r.tag])).toEqual([
    ['i101', 'military.1'],
    ['i102', 'military.1'],
    ['i103', 'military.2'],
    ['i104', 'ai.1'],
  ]);
  expect(rows[0]!.color).toBe(rows[2]!.color); // one section, one colour
  expect(rows[3]!.color).not.toBe(rows[0]!.color);
});

test('a daily row carries what the list and the page show', () => {
  const [first, , untitled, post] = dailyRows(digest);
  expect(first).toMatchObject({ title: 'Strikes on the capital', score: 9, source: 'rss:feed1', date: '2026-11-21' });
  expect(untitled!.title).toBe('Summary of item 3: something happened, and here is what it was.'); // no title: the summary's start
  expect(text(first!.detail)).toContain('Importance reasoning:\nReason 1: it could escalate.');
  expect(text(first!.detail)).toContain('Point military.1 (Military): Strikes reported');
  expect(post!.discussionUrl).toBe('https://reddit.com/r/x/4');
  expect(text(post!.detail)).toContain('Discussion:\nhttps://reddit.com/r/x/4');
});

test('the brief names the top points', () => {
  expect(text(dailyBrief(digest).lines)).toContain('The day in brief.');
  expect(text(dailyBrief(digest).lines)).toContain('military.1  Strikes reported');
});

test('a weekly storyline counts the items behind its points once, lists them by daily point, and opens the most important', () => {
  const line = weeklyLines(weekly)[1];
  expect(line).toMatchObject({
    id: 'w2026-11-24//military.1',
    tag: 'military.1',
    score: 9,
    source: 'Iran, Israel',
    url: 'https://example.org/103',
  });
  const page = text(line!.detail);
  expect(page).toContain('Sources (3), by daily point');
  expect(page).toContain('2026-11-24  Alert raised');
});

test('countries come the most severe first, and open their items', () => {
  const rows = countryRows(map);
  expect(rows.map((r) => r.tag)).toEqual(['critical', 'high', 'high', 'low']);
  expect(rows.map((r) => r.title.split(':')[0])).toEqual(['Iran', 'Israel', 'United States', 'France']);
  expect(rows[0]).toMatchObject({ id: '', open: { tab: 'country', code: 'IRN', days: 7 } });
});

test('an item of a country has the id the daily digest gives it, so a mark is shared', () => {
  expect(countryItemRows(iran).map((r) => r.id)).toEqual(['i101', 'i205']);
  expect(countryItemRows(iran)[0]).toMatchObject({ tag: 'tweet', title: "What tweet 101 says, in the model's words." });
});

test('a possibly new item shows its closest earlier item, when there is one', () => {
  const [withNearest, alone] = possiblyNewRows(possiblyNew);
  expect(text(withNearest!.detail)).toContain('Closest earlier item (similarity 0.41');
  expect(text(withNearest!.detail)).toContain('What tweet 12 says');
  expect(text(alone!.detail)).not.toContain('Closest earlier item');
});

test("other people's text cannot send control characters to the terminal", () => {
  const said = 'A comment with an escape \u001b[2J in it.\nAnd a second line.';
  expect(head(said)).toBe('A comment with an escape [2J in it. And a second line.');
  expect(text(wrapLines([{ text: said }], 80))).toBe('A comment with an escape [2J in it.\nAnd a second line.');
});

test('head cuts a long text to one line', () => {
  expect(head('a\n b')).toBe('a b');
  expect(head('x'.repeat(200), 10)).toBe(`${'x'.repeat(9)}…`);
});

test('wrapLines breaks at spaces, keeps empty lines and the tone, and cuts a word longer than the line', () => {
  expect(wrapLines([{ text: 'one two three four', tone: 'dim' }, { text: '' }], 10)).toEqual([
    { text: 'one two', tone: 'dim' },
    { text: 'three four', tone: 'dim' },
    { text: '', tone: undefined },
  ]);
  expect(wrapLines([{ text: 'https://example.org/a-very-long-link' }], 12).map((l) => l.text)).toEqual([
    'https://exam',
    'ple.org/a-ve',
    'ry-long-link',
  ]);
});

test('the filter ignores case, takes ANY(x)ANY(y) for both words in any order, and refuses what is not a regular expression', () => {
  expect(filterRegex('iran')!.test('Strikes on Iran')).toBe(true);
  const both = filterRegex('ANY(strike)ANY(iran)')!;
  expect(both.test('Iran: a strike')).toBe(true);
  expect(both.test('Iran: a speech')).toBe(false);
  expect(filterRegex('(')).toBeNull();
});

test('the top storylines come first, as on the page, and are the same storyline as their row under the desk', () => {
  const all = weeklyRows(weekly);
  // A header opens the top block and an empty line closes it: both belong to it, and are nothing to read.
  expect(all[0]).toMatchObject({ gap: true, id: '', title: '── Top threats · 1 storyline ──', section: 'Top threats' });
  expect(all[2]).toMatchObject({ gap: true, id: '', title: '', section: 'Top threats' });
  // A desk without blocks has a header too.
  expect(all.filter((r) => r.gap).map((r) => r.title)).toEqual([
    '── Top threats · 1 storyline ──',
    '',
    '── Military · 1 storyline ──',
    '── Iran · 1 storyline ──',
  ]);
  const rows = all.filter((r) => !r.gap);
  expect(rows.map((r) => [r.section, r.tag])).toEqual([
    ['Top threats', 'military.1'],
    ['Military', 'military.1'],
    ['Iran', 'country:IRN.1'],
  ]);
  expect(rows[0]!.id).toBe(rows[1]!.id);
  expect(rows[0]!.keep).toEqual(rows[1]!.keep);
  expect(rows[0]!.color).not.toBe(rows[1]!.color); // the top block has a colour of its own
  // Without a top block there is neither its header nor the empty line.
  const untopped = weeklyRows({ ...weekly, report: { ...weekly.report, top: [] } });
  expect(untopped.filter((r) => r.gap).map((r) => r.title)).toEqual([
    '── Military · 1 storyline ──',
    '── Iran · 1 storyline ──',
  ]);
});

test('under a desk the storylines come block by block, each block in its own colour, and what is in no block follows', () => {
  const military = weekly.report.sections[0]!;
  const regions = ['Iran', 'Yemen', 'Yemen', 'Iran', 'Yemen'];
  const line = (n: number, severity: number) => ({
    ...military.storylines[0]!,
    id: `military.${n}`,
    severity,
    regions: [regions[n - 1]!, 'United States'],
  });
  const clustered = {
    ...weekly,
    report: {
      ...weekly.report,
      // The report's order: the most severe first.
      sections: [{ ...military, storylines: [1, 2, 3, 4, 5].map((n) => line(n, 10 - n)) }, weekly.report.sections[1]!],
    },
    // "military.9" is not in the report, and "military.3" is named twice: both are passed over.
    clusters: {
      military: [
        ['military.4', 'military.2', 'military.9'],
        ['military.3', 'military.5', 'military.3'],
      ],
    },
  };
  const under = weeklyRows(clustered).filter((r) => r.section !== 'Top threats');
  // Each group opens with its header, in the group's colour.
  expect(under.map((r) => (r.gap ? r.title : r.tag))).toEqual([
    '── Military · block 1 of 2 · United States, Iran · 2 storylines ──',
    'military.4',
    'military.2',
    '── Military · block 2 of 2 · Yemen, United States · 2 storylines ──',
    'military.3',
    'military.5',
    '── Military · in no block · 1 storyline ──',
    'military.1',
    '── Iran · 1 storyline ──',
    'country:IRN.1',
  ]);
  expect(under[0]!.color).toBe(under[1]!.color);
  expect(under[3]!.color).toBe(under[4]!.color);
  const rows = under.filter((r) => !r.gap);
  // What the heading says of the row under the cursor: which block, the regions most of it is about, and how many storylines.
  expect(rows.map((r) => r.block)).toEqual([
    'block 1 of 2: United States, Iran (2)',
    'block 1 of 2: United States, Iran (2)',
    'block 2 of 2: Yemen, United States (2)',
    'block 2 of 2: Yemen, United States (2)',
    'in no block (1)',
    undefined, // a desk without blocks
  ]);
  expect(rows.map((r) => [r.tag, r.cluster])).toEqual([
    ['military.4', 'military/0'],
    ['military.2', 'military/0'],
    ['military.3', 'military/1'],
    ['military.5', 'military/1'],
    ['military.1', undefined], // in no block: after the blocks
    ['country:IRN.1', undefined], // a desk without blocks: as the report has it
  ]);
  const colors = rows.map((r) => r.color);
  expect(colors[0]).toBe(colors[1]);
  expect(colors[2]).toBe(colors[3]);
  expect(new Set([colors[0], colors[2], colors[4], colors[5]]).size).toBe(4);
  // The top block is as the report has it, and its row is still the same storyline as the one under the desk.
  const first = weeklyLines(clustered)[0]!;
  expect(first).toMatchObject({ section: 'Top threats', tag: 'military.1' });
  expect(first.id).toBe(rows[4]!.id);
  expect(colors).not.toContain(first.color);
});

test('what M keeps of a storyline is what the weekly page copies: the id, the threat, and the text with its best sources', () => {
  const [, line, iranLine] = weeklyLines(weekly);
  expect(line!.keep).toMatchObject({
    id: '/digest/week/2026-11-24:military.1',
    headline: 'A week of strikes',
    desk: 'Military',
  });
  expect(line!.keep!.texts.plain).toBe(
    [
      'A week of strikes',
      '',
      '> Strikes went on all week. Cities raised their alert.',
      '',
      'Sources:',
      '- Item 103 (feed103, news, 24 Nov 10:00 UTC) https://example.org/103',
      '- Item 102 (feed102, news, 24 Nov 10:00 UTC) https://example.org/102',
      '- Item 101 (feed101, news, 24 Nov 10:00 UTC)',
      '',
    ].join('\n'),
  );
  expect(line!.keep!.texts.markdown).toContain('### A week of strikes\n\n> Strikes went on all week.');
  expect(line!.keep!.texts.markdown).toContain('- [Item 103](https://example.org/103)');
  expect(iranLine!.fileName).toBe('irans-talks-stall-again.md');
});

test('what M keeps of a daily item is its point, as the daily page names it: the items of one point share it', () => {
  const [first, second, , post] = dailyRows(digest);
  expect(first!.keep!.id).toBe('day:2026-11-24:military.1');
  expect(second!.keep).toEqual(first!.keep);
  expect(first!.keep!.texts.plain.startsWith('Strikes reported\n\n> Several outlets report strikes.\n\n')).toBe(true);
  expect(first!.section).toBe('Military');
  expect(post!.section).toBe('AI');
  expect(first!.fileName).toBe('strikes-reported.md');
});

test('a storyline written sentence by sentence shows a numbered marker per source, and the digits open them', () => {
  const line = weeklyLines(weekly)[1]!;
  const page = text(line.detail);
  expect(page).toContain('Strikes went on all week.[1] Cities raised their alert.[2][1]'); // a source cited twice keeps its number
  expect(page).toContain('[1] Item 102 | rss:feed102 | 2026-11-24\n    https://example.org/102');
  expect(line.cites).toEqual(['https://example.org/102', 'https://example.org/103']);
  expect(weeklyLines(weekly)[2]!.cites).toEqual([]); // no claims: the text as it is
});

test('the brief of a weekly has its summary with markers, the top block, and for a topic the key themes and the bottom line', () => {
  const general = weeklyBrief(weekly);
  expect(text(general.lines)).toContain('Strikes went on.[1][2] Alerts were raised.[2]'); // a source the weekly does not have gets no marker
  expect(text(general.lines)).toContain('Top threats:\nmilitary.1  A week of strikes');
  expect(general.cites).toEqual(['https://example.org/103', 'https://example.org/102']);
  const ai = weeklyBrief({
    ...weekly,
    report: {
      ...weekly.report,
      topic: 'ai',
      themes: [{ text: 'Labs race.', sources: ['7/101'] }],
      bottomLine: [{ text: 'Watch the labs.', sources: [] }],
    },
  });
  expect(text(ai.lines)).toContain('Top developments:');
  expect(text(ai.lines)).toContain('Key themes:\n- Labs race.[3]');
  expect(text(ai.lines)).toContain('Bottom line:\nWatch the labs.');
  expect(ai.cites[2]).toBe(''); // item 101 has no link: the digit says so instead of opening another
});

test('a point lists its three most important items first as its main ones, and the rest after them', () => {
  const items = Object.fromEntries(
    [4, 9, 6, 9, 2].map((importance, i) => [
      String(i + 1),
      { ...digest.report.items['101']!, importance, title: `Item ${i + 1}` },
    ]),
  );
  const section = digest.report.sections[0]!;
  const rows = dailyRows({
    ...digest,
    report: {
      ...digest.report,
      top: [],
      items,
      sections: [
        { ...section, points: [{ ...section.points[0]!, id: 'military.1', items: ['1', '2', '3', '4', '5'] }] },
      ],
    },
  });
  expect(rows.map((r) => [r.title, r.score, r.part])).toEqual([
    ['Item 2', 9, 'main'],
    ['Item 4', 9, 'main'], // equal importance: the report's order
    ['Item 3', 6, 'main'],
    ['Item 1', 4, 'more'],
    ['Item 5', 2, 'more'],
  ]);
});

test('the better source of a point is its first row, its card’s first source, and what O opens on a storyline', () => {
  const better = { title: 'Reuters  on the strikes', url: 'https://www.reuters.com/a', site: 'reuters.com' };
  const report = digest.report;
  const withBetter = {
    ...digest,
    report: {
      ...report,
      sections: report.sections.map((s) => ({
        ...s,
        points: s.points.map((p) => (p.id === 'military.1' ? { ...p, betterSource: better } : p)),
      })),
    },
  };
  const rows = dailyRows(withBetter);
  expect(rows.map((r) => r.id)).toEqual(['b2026-11-24/military.1', 'i101', 'i102', 'i103', 'i104']);
  expect(rows[0]).toMatchObject({
    tag: 'military.1',
    cluster: 'military.1',
    part: 'main',
    score: null,
    title: 'Reuters on the strikes',
    source: 'reuters.com (found by search)',
    url: 'https://www.reuters.com/a',
    summary: 'Several outlets report strikes.',
  });
  expect(rows[0]!.keep).toBe(rows[1]!.keep); // marked, copied and written with its point
  expect(rows[0]!.keep!.texts.plain).toContain('https://www.reuters.com/a (found by search, check it)');
  expect(rows[0]!.card!.sources[0]).toEqual({
    label: 'reuters.com · found by search',
    url: 'https://www.reuters.com/a',
  });
  expect(rows[0]!.detail.map((l) => l.text).join('\n')).toContain('Found by a web search');

  const [key, info] = Object.entries(weekly.points)[0]!;
  const lines = weeklyLines({ ...weekly, points: { ...weekly.points, [key]: { ...info, betterSource: better } } });
  const [, pointId] = key.split('/');
  const line = lines.find((r) => r.detail.some((l) => l.text.includes('Main source')));
  expect(pointId).toBeTruthy();
  expect(line).toMatchObject({ url: 'https://www.reuters.com/a', discussionUrl: null });
  expect(line!.card!.sources[0]!.url).toBe('https://www.reuters.com/a');
});
