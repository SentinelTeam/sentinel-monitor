// What the TUI lists: every screen is a list of rows, and a row opens into a page of lines. These functions turn the API's responses
// (api/schemas.ts) into rows. Pure: no network, no terminal.
import type {
  Digest,
  MapCountryItem,
  MapCountryResponse,
  MapResponse,
  PossiblyNewResponse,
  WeeklyDigest,
} from '../api/schemas';
import { itemIds, type Marked } from '../frontend/reader/marked';
import {
  markdownFileName,
  pointMarkdown,
  SOURCES_COPIED,
  storylineBetterSource,
  storylineMarkdown,
  topSources,
  type BetterSource,
} from '../frontend/reader/markdown';
import { cardSource, type Card, type CardSource } from './card';

// A screen and what it is asked with. `date` is YYYY-MM-DD or "latest".
export type View =
  | { tab: 'daily'; date: string }
  | { tab: 'weekly'; date: string; topic?: string }
  | { tab: 'countries'; days: number }
  | { tab: 'country'; code: string; days: number }
  | { tab: 'new'; days: number };

export type Tone = 'title' | 'label' | 'dim' | 'warm';
export interface Line {
  text: string;
  tone?: Tone;
}

export interface Row {
  id: string; // what the read marks remember; '' for a row that cannot be marked (a country)
  tag: string; // the point it belongs to ("military.2"), a level, a kind
  color: string; // of the tag: rows of one group share it
  score: number | null; // importance, 1–10
  title: string;
  source: string;
  date: string; // YYYY-MM-DD, or ''
  url: string | null;
  discussionUrl: string | null;
  summary: string; // what Save writes under the title
  detail: Line[]; // the page Enter opens, one paragraph per line (wrapped when drawn)
  open?: View; // Enter opens this list instead of the page
  // The point an item of Daily supports, or the block of similar storylines a storyline of Weekly is in: C works on the rows of one cluster
  cluster?: string;
  // Which part of its cluster: 'main' for the point's best sources (the ones the daily page shows), 'more' for the rest (the page's
  // "N more sources"). C takes one part at a time, as eye-of-sauron's took a cluster's central items or its outliers.
  part?: 'main' | 'more';
  section?: string; // the desk it is under ("Military"): what [ and ] jump between
  // Weekly: where the row is in its desk, for the heading: "block 2 of 27: Yemen, Saudi Arabia (14)", or "in no block (3)". The name is
  // the regions most storylines of the block are about: a hint of what the block is, not a title anybody wrote.
  block?: string;
  // A line that is not an item: the header of a block of Weekly (its title is the header), or an empty line (no title). Nothing to read,
  // mark or open: the cursor passes over it.
  gap?: true;
  // What M keeps for the export, as the reading pages do: a daily point or a weekly storyline, written in both formats when marked
  // (frontend/reader/marked.ts). The items of one point share it.
  keep?: Marked;
  card?: Card; // what I draws as an image: the point or storyline, with its best sources (card.ts). The items of one point share it.
  fileName?: string; // of the .md that W writes for it alone
  cites?: string[]; // the links of the numbered markers on its page: the digit keys open them
}

const PALETTE = ['yellow', 'redBright', 'cyan', 'green', 'magenta', 'blueBright', '#ff8700', 'white'];
const colorOf = (group: number): string => PALETTE[group % PALETTE.length]!;
// Weekly: the top block has a colour of its own, and the blocks under the desks take the others in turn.
const TOP_COLOR = 'white';
const BLOCK_COLORS = PALETTE.filter((c) => c !== TOP_COLOR);
const blockColor = (n: number): string => BLOCK_COLORS[n % BLOCK_COLORS.length]!;
const LEVEL_COLOR = { critical: 'redBright', high: '#ff8700', medium: 'yellow', low: 'gray' } as const;
const KIND = {
  news_article: 'news',
  reddit_post: 'reddit',
  reddit_comment: 'comment',
  tweet: 'tweet',
  chan_post: '4chan',
  forum_comment: 'forum',
} as const;
const KINDS = Object.keys(KIND);

// The text is other people's: control characters (an escape sequence could redraw the terminal) are dropped before anything is shown.
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g;
export const clean = (s: string): string => s.replace(CONTROL, '');
export const oneLine = (s: string): string => clean(s).replace(/\s+/g, ' ').trim();
export function head(s: string, max = 140): string {
  const flat = oneLine(s);
  return flat.length <= max ? flat : `${flat.slice(0, max - 1)}…`;
}

const day = (time: string): string => time.slice(0, 10);
const minute = (time: string): string => `${time.slice(0, 10)} ${time.slice(11, 16)}`;
const blank: Line = { text: '' };

function links(url: string | null, discussionUrl: string | null): Line[] {
  const lines: Line[] = [];
  if (url) lines.push(blank, { text: 'URL:', tone: 'label' }, { text: url });
  if (discussionUrl) lines.push(blank, { text: 'Discussion:', tone: 'label' }, { text: discussionUrl });
  return lines;
}

// The better source of a point or storyline (the article from a good outlet the daily report found by a web search), as the first
// source of its card, with the best of its own after it: SOURCES_COPIED in all, as the copy has them.
const FOUND = 'found by search';
function cardSources<T extends Parameters<typeof cardSource>[0] & { importance: number; publishedAt: string }>(
  own: T[],
  better: BetterSource | undefined,
): CardSource[] {
  if (!better) return topSources(own).map(cardSource);
  return [
    { label: `${better.site} · ${FOUND}`, url: better.url },
    ...topSources(
      own.filter((it) => it.url !== better.url),
      SOURCES_COPIED - 1,
    ).map(cardSource),
  ];
}

const MAIN_SOURCES = 3; // the sources the daily page shows under a point before "N more sources" (SOURCES_SHOWN in frontend/reader/DigestPage.tsx)

// ── the daily digest: its items, in the report's order, each tagged with the point it supports ──

export function dailyRows(digest: Digest): Row[] {
  const rows: Row[] = [];
  const seen = new Set<string>();
  digest.report.sections.forEach((section, group) => {
    for (const point of section.points) {
      const keep: Marked = {
        id: `day:${digest.date}:${point.id}`, // as the daily page names it
        headline: point.headline,
        desk: section.label,
        texts: {
          plain: pointMarkdown(point, digest.report.items, 'plain'),
          markdown: pointMarkdown(point, digest.report.items, 'markdown'),
        },
        items: itemIds(point.items),
      };
      // As the daily page lists a point's sources: the most important first, the first few shown and the rest folded.
      const sources = point.items
        .filter((key) => digest.report.items[key])
        .sort((a, b) => digest.report.items[b]!.importance - digest.report.items[a]!.importance);
      const card: Card = {
        headline: point.headline,
        text: point.text,
        sources: cardSources(
          sources.map((key) => digest.report.items[key]!),
          point.betterSource,
        ),
      };
      // The better source of the point is its first row: the main source, before the point's own. It is not an item: no importance,
      // no summary of its own (S saves the text of the point under its title).
      const better = point.betterSource;
      if (better)
        rows.push({
          id: `b${digest.date}/${point.id}`,
          tag: point.id,
          cluster: point.id,
          part: 'main',
          section: section.label,
          keep,
          card,
          fileName: markdownFileName(point.headline),
          color: colorOf(group),
          score: null,
          title: oneLine(better.title),
          source: `${better.site} (${FOUND})`,
          date: '',
          url: better.url,
          discussionUrl: null,
          summary: oneLine(point.text),
          detail: [
            { text: oneLine(better.title), tone: 'title' },
            { text: `Source: ${better.site} | Found by a web search and picked by a model, not collected: check it` },
            blank,
            { text: `Point ${point.id} (${section.label}): ${point.headline}`, tone: 'label' },
            { text: point.text },
            ...links(better.url, null),
          ],
        });
      for (const [n, key] of sources.entries()) {
        const item = digest.report.items[key];
        if (!item || seen.has(key)) continue; // an item behind two points is listed under the first
        seen.add(key);
        const title = item.title ? oneLine(item.title) : head(item.summary);
        rows.push({
          id: `i${key}`,
          tag: point.id,
          cluster: point.id,
          part: n < MAIN_SOURCES ? 'main' : 'more',
          section: section.label,
          keep,
          card,
          fileName: markdownFileName(point.headline),
          color: colorOf(group),
          score: item.importance,
          title,
          source: item.source,
          date: day(item.publishedAt),
          url: item.url,
          discussionUrl: item.discussionUrl ?? null,
          summary: oneLine(item.summary),
          detail: [
            { text: title, tone: 'title' },
            { text: `Source: ${item.source} | Date: ${minute(item.publishedAt)} | Importance: ${item.importance}` },
            blank,
            { text: 'Summary:', tone: 'dim' },
            { text: item.summary, tone: 'dim' },
            ...(item.reason
              ? [
                  blank,
                  { text: 'Importance reasoning:', tone: 'warm' as const },
                  { text: item.reason, tone: 'warm' as const },
                ]
              : []),
            blank,
            { text: `Point ${point.id} (${section.label}): ${point.headline}`, tone: 'label' },
            { text: point.text },
            ...links(item.url, item.discussionUrl ?? null),
          ],
        });
      }
    }
  });
  return rows;
}

// A page of lines and the links its numbered markers stand for.
export interface Page {
  lines: Line[];
  cites: string[];
}

// The day in brief, as the report wrote it: the page B opens.
export function dailyBrief(digest: Digest): Page {
  const points = new Map(digest.report.sections.flatMap((s) => s.points.map((p) => [p.id, p.headline] as const)));
  return {
    lines: [
      { text: `Daily digest ${digest.date}`, tone: 'title' },
      blank,
      { text: digest.report.summary || '(the report has no summary)', tone: 'dim' },
      ...(digest.report.top.length > 0 ? [blank, { text: 'Top:', tone: 'label' as const }] : []),
      ...digest.report.top.map((id) => ({ text: `${id}  ${points.get(id) ?? ''}` })),
    ],
    cites: [],
  };
}

// ── the weekly digest: its storylines; a storyline's page lists the items behind its daily points ──

type Storyline = WeeklyDigest['report']['sections'][number]['storylines'][number];
type WeeklySource = WeeklyDigest['points'][string]['items'][number];
type Claim = { text: string; sources: string[] };

// A text written sentence by sentence, each with numbered markers for the sources behind it, as the weekly page shows it. One count
// runs through a whole page (`cited`), so a number is one link: the digit keys open it.
function claimText(claims: Claim[], items: Map<string, WeeklySource>, cited: WeeklySource[]): string {
  return claims
    .map((c) => {
      const marks = c.sources.flatMap((key) => {
        const item = items.get(key);
        if (!item) return [];
        const at = cited.indexOf(item);
        return [`[${at >= 0 ? at + 1 : cited.push(item)}]`];
      });
      return `${c.text}${marks.join('')}`;
    })
    .join(' ');
}

function citedLines(cited: WeeklySource[]): Line[] {
  if (cited.length === 0) return [];
  return [
    blank,
    { text: `Cited (${cited.length > 9 ? '1 to 9' : `1 to ${cited.length}`} open the source):`, tone: 'label' },
    ...cited.flatMap((i, n) => [
      { text: `[${n + 1}] ${head(i.title, 200)} | ${i.source} | ${day(i.publishedAt)}`, tone: 'warm' as const },
      ...(i.url ? [{ text: `    ${i.url}` }] : []),
    ]),
  ];
}
const citeLinks = (cited: WeeklySource[]): string[] => cited.map((i) => i.url ?? i.discussionUrl ?? '');

const allItems = (weekly: WeeklyDigest): Map<string, WeeklySource> =>
  new Map(
    Object.values(weekly.points)
      .flatMap((p) => p.items)
      .map((i) => [i.key, i] as const),
  );

// The path of the weekly's page on the site: it tells a storyline of this weekly from one of another week or of a topic's weekly.
const weeklyScope = (weekly: WeeklyDigest): string =>
  `/digest/${weekly.report.topic ? `${weekly.report.topic}/` : ''}week/${weekly.weekEnd}`;

function storylineRow(weekly: WeeklyDigest, line: Storyline, desk: string, section: string, color: string): Row {
  const points = line.points.flatMap((p) => {
    const found = weekly.points[`${p.digestId}/${p.pointId}`];
    return found ? [found] : [];
  });
  const byKey = new Map(points.flatMap((p) => p.items).map((i) => [i.key, i] as const));
  const items = [...byKey.values()].sort((a, b) => b.importance - a.importance);
  const best = items.find((i) => i.url) ?? items[0];
  const better = storylineBetterSource(line, weekly.points); // the main source, when the daily reports found one
  const first = line.dates[0]!;
  const last = line.dates.at(-1)!;
  const counts = line.sources;
  const cited: WeeklySource[] = [];
  const text = line.claims ? claimText(line.claims, allItems(weekly), cited) : line.text;
  return {
    id: `w${weekly.weekEnd}/${weekly.report.topic ?? ''}/${line.id}`,
    tag: line.id,
    color,
    score: line.severity ?? null,
    title: oneLine(line.headline),
    source: (line.regions ?? []).slice(0, 2).join(', '),
    date: last,
    url: better?.url ?? best?.url ?? null,
    discussionUrl: better ? null : (best?.discussionUrl ?? null),
    summary: oneLine(line.text),
    section,
    keep: {
      id: `${weeklyScope(weekly)}:${line.id}`, // as the weekly page names it
      headline: line.headline,
      desk,
      texts: {
        plain: storylineMarkdown(line, weekly.points, 'plain'),
        markdown: storylineMarkdown(line, weekly.points, 'markdown'),
      },
      items: itemIds(items.map((i) => i.key)),
    },
    card: {
      headline: line.headline,
      text: line.text,
      sources: cardSources(items, better),
    },
    fileName: markdownFileName(line.headline),
    cites: citeLinks(cited),
    detail: [
      { text: oneLine(line.headline), tone: 'title' },
      {
        text: [
          `Section: ${desk}`,
          line.severity ? `Severity: ${line.severity}` : '',
          `Days: ${first === last ? first : `${first} to ${last}`}`,
          line.regions?.length ? `Regions: ${line.regions.join(', ')}` : '',
        ]
          .filter(Boolean)
          .join(' | '),
      },
      ...(counts
        ? [
            {
              text: `Behind it: ${counts.news} news, ${counts.tweets} tweets, ${counts.reddit} Reddit, ${counts.chan ?? 0} 4chan, ${counts.forums ?? 0} forums`,
            },
          ]
        : []),
      blank,
      { text, tone: 'dim' },
      ...citedLines(cited),
      blank,
      ...(better
        ? [
            { text: `Main source (${FOUND}: check it); O opens it:`, tone: 'label' as const },
            { text: `  ${head(better.title, 200)} | ${better.site}`, tone: 'warm' as const },
            { text: `     ${better.url}` },
            blank,
          ]
        : []),
      {
        text: `Sources (${items.length}), by daily point${better ? '' : '; O opens the most important'}:`,
        tone: 'label',
      },
      ...points.flatMap((p) => [
        { text: `${p.date}  ${oneLine(p.headline)}`, tone: 'label' as const },
        ...(p.betterSource
          ? [
              {
                text: `  +  ${head(p.betterSource.title, 200)} | ${p.betterSource.site} | ${FOUND}`,
                tone: 'warm' as const,
              },
              { text: `     ${p.betterSource.url}` },
            ]
          : []),
        ...p.items.flatMap((i) => [
          {
            text: `  ${i.importance}  ${head(i.title, 200)} | ${i.source} | ${day(i.publishedAt)}`,
            tone: 'warm' as const,
          },
          ...(i.url ? [{ text: `     ${i.url}` }] : []),
        ]),
      ]),
    ],
  };
}

// What the top block is called: the general weekly's are threats, a topic's are developments.
export const topTitle = (weekly: WeeklyDigest): string => (weekly.report.topic ? 'Top developments' : 'Top threats');

// The regions most of these storylines are about, at most two: what a block is called.
function commonRegions(lines: Storyline[]): string {
  const count = new Map<string, number>();
  for (const line of lines) for (const r of (line.regions ?? []).slice(0, 2)) count.set(r, (count.get(r) ?? 0) + 1);
  return [...count]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 2)
    .map(([name]) => name)
    .join(', ');
}

// A header (with a title) or an empty line (without).
const gapRow = (section: string, title = '', color = ''): Row => ({
  id: '',
  tag: '',
  color,
  score: null,
  title,
  source: '',
  date: '',
  url: null,
  discussionUrl: null,
  summary: '',
  detail: [],
  section,
  gap: true,
});

const header = (section: string, text: string, color: string): Row => gapRow(section, `── ${text} ──`, color);
const storylines = (n: number): string => `${n} ${n === 1 ? 'storyline' : 'storylines'}`;

// The top storylines first, as the page shows them, in a colour of their own, then an empty line, then every desk. A top storyline is
// listed twice: the two rows are one storyline, with one mark.
//
// Under a desk the storylines come in blocks of similar ones (`weekly.clusters`, api/weekly-digests/clusters.ts), as eye-of-sauron's
// clusters did: one subject after another, each block in its own colour, and C reads a whole block. What is in no block follows, in the
// report's order (the most severe first), which is also the order of a desk without blocks.
//
// Every group has a header in its colour: the top block, each block ("Military · block 2 of 27 · Yemen, Saudi Arabia · 14 storylines"),
// what is left of a desk, and a desk without blocks.
export function weeklyRows(weekly: WeeklyDigest): Row[] {
  const rows: Row[] = [];
  const top: Row[] = [];
  let shade = 0; // a block, and what is left of a desk, takes the next colour: two neighbours never share one
  for (const section of weekly.report.sections) {
    const byId = new Map(section.storylines.map((l) => [l.id, l] as const));
    const placed = new Set<string>();
    // The blocks as they will be shown: without the ids the report does not have, and without a storyline named twice.
    const blocks = (weekly.clusters?.[section.desk] ?? [])
      .map((block, n) => ({
        n,
        lines: block.flatMap((id) => {
          const line = byId.get(id);
          if (!line || placed.has(id)) return [];
          placed.add(id);
          return [line];
        }),
      }))
      .filter((b) => b.lines.length > 0);
    blocks.forEach(({ n, lines }, at) => {
      const color = blockColor(shade++);
      const regions = commonRegions(lines);
      const block = `block ${at + 1} of ${blocks.length}${regions ? `: ${regions}` : ''} (${lines.length})`;
      rows.push(
        header(
          section.label,
          [section.label, `block ${at + 1} of ${blocks.length}`, regions, storylines(lines.length)]
            .filter(Boolean)
            .join(' · '),
          color,
        ),
      );
      for (const line of lines)
        rows.push({
          ...storylineRow(weekly, line, section.label, section.label, color),
          cluster: `${section.desk}/${n}`,
          block,
        });
    });
    const rest = section.storylines.filter((l) => !placed.has(l.id));
    const color = rest.length ? blockColor(shade++) : '';
    if (rest.length)
      rows.push(
        header(
          section.label,
          [section.label, blocks.length ? 'in no block' : '', storylines(rest.length)].filter(Boolean).join(' · '),
          color,
        ),
      );
    for (const line of rest)
      rows.push({
        ...storylineRow(weekly, line, section.label, section.label, color),
        ...(blocks.length ? { block: `in no block (${rest.length})` } : {}),
      });
    for (const line of section.storylines)
      if (weekly.report.top.includes(line.id))
        top.push(storylineRow(weekly, line, section.label, topTitle(weekly), TOP_COLOR));
  }
  top.sort((a, b) => weekly.report.top.indexOf(a.tag) - weekly.report.top.indexOf(b.tag));
  if (!top.length) return rows;
  const title = topTitle(weekly);
  return [header(title, `${title} · ${storylines(top.length)}`, TOP_COLOR), ...top, gapRow(title), ...rows];
}

// The week in brief, with the key themes and the bottom line of a topic's weekly: the page B opens.
export function weeklyBrief(weekly: WeeklyDigest): Page {
  const r = weekly.report;
  const items = allItems(weekly);
  const cited: WeeklySource[] = [];
  const headlines = new Map(r.sections.flatMap((s) => s.storylines.map((l) => [l.id, l.headline] as const)));
  const lines: Line[] = [
    { text: `Weekly digest, week ending ${weekly.weekEnd}${r.topic ? ` (${r.topic})` : ''}`, tone: 'title' },
    blank,
    {
      text: (r.summaryClaims ? claimText(r.summaryClaims, items, cited) : r.summary) || '(the report has no summary)',
      tone: 'dim',
    },
    ...(r.top.length > 0 ? [blank, { text: `${topTitle(weekly)}:`, tone: 'label' as const }] : []),
    ...r.top.map((id) => ({ text: `${id}  ${headlines.get(id) ?? ''}` })),
    ...(r.themes?.length ? [blank, { text: 'Key themes:', tone: 'label' as const }] : []),
    ...(r.themes ?? []).map((t) => ({ text: `- ${claimText([t], items, cited)}` })),
    ...(r.bottomLine?.length
      ? [
          blank,
          { text: 'Bottom line:', tone: 'label' as const },
          { text: claimText(r.bottomLine, items, cited), tone: 'dim' as const },
        ]
      : []),
  ];
  return { lines: [...lines, ...citedLines(cited)], cites: citeLinks(cited) };
}

// ── the map, as a list: the countries by how severe, and the top items of one ──

const LEVELS = ['critical', 'high', 'medium', 'low'];

export function countryRows(map: MapResponse): Row[] {
  return [...map.countries]
    .sort(
      (a, b) =>
        LEVELS.indexOf(a.level) - LEVELS.indexOf(b.level) || b.maxImportance - a.maxImportance || b.items - a.items,
    )
    .map((c) => ({
      id: '',
      tag: c.level,
      color: LEVEL_COLOR[c.level],
      score: c.maxImportance,
      title: `${c.name}${c.headline ? `: ${oneLine(c.headline)}` : ''}`,
      source: `${c.items} items`,
      date: '',
      url: null,
      discussionUrl: null,
      summary: '',
      detail: [],
      open: { tab: 'country', code: c.code, days: map.days },
    }));
}

function itemLines(item: MapCountryItem): Line[] {
  return [
    { text: item.title ? oneLine(item.title) : head(item.summary), tone: 'title' },
    { text: `Source: ${item.source} | Date: ${minute(item.publishedAt)} | Importance: ${item.importance}` },
    blank,
    { text: 'Summary:', tone: 'dim' },
    { text: item.summary, tone: 'dim' },
  ];
}

function itemRow(item: MapCountryItem, more: Line[] = []): Row {
  return {
    id: `i${item.id}`, // the same id the daily digest uses: an item read there is read here
    tag: KIND[item.kind],
    color: colorOf(KINDS.indexOf(item.kind)),
    score: item.importance,
    title: item.title ? oneLine(item.title) : head(item.summary),
    source: item.source,
    date: day(item.publishedAt),
    url: item.url,
    discussionUrl: item.discussionUrl,
    summary: oneLine(item.summary),
    detail: [...itemLines(item), ...more, ...links(item.url, item.discussionUrl)],
  };
}

export const countryItemRows = (country: MapCountryResponse): Row[] => country.items.map((i) => itemRow(i));

// ── possibly new: the kept items nothing earlier resembles, each with its closest earlier item ──

export function possiblyNewRows(found: PossiblyNewResponse): Row[] {
  return found.items.map((item) =>
    itemRow(
      item,
      item.nearest
        ? [
            blank,
            {
              text: `Closest earlier item (similarity ${item.similarity.toFixed(2)}, 1 is the same text):`,
              tone: 'warm',
            },
            {
              text: `${item.nearest.title ? oneLine(item.nearest.title) : head(item.nearest.summary)} | ${item.nearest.source} | ${day(item.nearest.publishedAt)}`,
              tone: 'warm',
            },
            { text: item.nearest.summary, tone: 'warm' },
          ]
        : [],
    ),
  );
}

// ── drawing helpers ──

// Breaks paragraphs into lines of at most `width` characters, at spaces when it can.
export function wrapLines(lines: Line[], width: number): Line[] {
  const out: Line[] = [];
  const max = Math.max(10, width);
  for (const line of lines) {
    for (const paragraph of clean(line.text).split('\n')) {
      let rest = paragraph.trimEnd();
      if (rest === '') {
        out.push({ text: '', tone: line.tone });
        continue;
      }
      while (rest.length > max) {
        const at = rest.lastIndexOf(' ', max);
        const cut = at > max / 2 ? at : max;
        out.push({ text: rest.slice(0, cut), tone: line.tone });
        rest = rest.slice(cut).trimStart();
      }
      out.push({ text: rest, tone: line.tone });
    }
  }
  return out;
}

// What F takes, as eye-of-sauron's filter did: a regular expression, case ignored; ANY(x)ANY(y) matches a title with both, in any order.
export function filterRegex(input: string): RegExp | null {
  try {
    return new RegExp(input.replaceAll('ANY(', '(?=.*'), 'i');
  } catch {
    return null;
  }
}
