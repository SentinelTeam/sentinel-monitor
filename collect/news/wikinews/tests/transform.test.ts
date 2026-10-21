import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { dayKey, pageTitle, parseUrl, recentDays } from '../fetch';
import { cleanWikitext, parseDay, toArticle } from '../transform';

// Two real day pages, as the API returned their wikitext on 2026-10-13, unchanged.
const page = (day: string) => readFileSync(new URL(`./${day}.wikitext`, import.meta.url), 'utf8');
const fetchedAt = new Date('2026-10-13T22:00:00Z');
const oct12 = parseDay(page('2026-10-12'), '2026-10-12');
const oct11 = parseDay(page('2026-10-11'), '2026-10-11');

describe('parseDay', () => {
  it('finds one event per leaf bullet (13 on 12 Oct, 18 on 11 Oct)', () => {
    expect(oct12).toHaveLength(13);
    expect(oct11).toHaveLength(18);
  });

  it('does not make events of the topic bullets above them', () => {
    const all = oct12.map((e) => e.text).join('\n');
    expect(all).not.toMatch(/^Yemeni civil war$/m);
    expect(oct12.map((e) => e.text)).not.toContain('Houthi–Saudi conflict');
  });

  it('gives an event its section and the topics above it, outermost first', () => {
    expect(oct12[0]).toMatchObject({
      section: 'Armed conflicts and attacks',
      topics: ['Yemeni civil war', 'Houthi–Saudi conflict', 'October 2026 attacks on Saudi Arabia airports'],
    });
  });

  it('does not carry the topics of one event over to the next', () => {
    const getty = oct12.find((e) => e.text.startsWith('American visual images company Getty Images'))!;
    expect(getty.section).toBe('Business and economy');
    expect(getty.topics).toEqual([]); // a top-level bullet with nothing under it is an event
    const nobel = oct12.find((e) => e.text.startsWith('American economists'))!;
    expect(nobel.topics).toEqual(['2026 Nobel Prizes']);
  });

  it('reads every source link of an event, with the outlet name, and takes them out of the text', () => {
    const shooting = oct12.find((e) => e.text.startsWith('A 14-year-old student'))!;
    expect(shooting.sources.map((s) => s.name)).toEqual(['AP', 'France 24']);
    expect(shooting.sources[0]!.url).toMatch(/^https:\/\/apnews\.com\//);
    expect(shooting.text).not.toMatch(/https?:|\[|\]/);
  });

  it('writes wiki links and quotes as plain text', () => {
    const e = oct12[0]!;
    expect(e.text).toBe(
      'The Houthis claim to have attacked King Khalid International Airport in Riyadh, Saudi Arabia, with a ballistic missile for a third consecutive day.',
    );
    expect(oct12.every((x) => !/\[\[|\]\]|''/.test(x.text))).toBe(true);
  });

  it('reads an outlet name that has italics and a <small> note', () => {
    const names = oct11.flatMap((e) => e.sources.map((s) => s.name));
    expect(names).toContain('Teletrece in Spanish');
    expect(names.every((n) => !/[<>']/.test(n))).toBe(true);
  });

  it('is empty for a page with no events', () => {
    expect(
      parseDay(
        '{{Current events|year=2026|month=10|day=14|top=yes}}\n<!-- All news items below this line -->\n',
        '2026-10-14',
      ),
    ).toEqual([]);
  });
});

describe('toArticle', () => {
  const rows = oct12.map((e) => toArticle(e, fetchedAt));

  it('builds the row: the cited article as the url, the first sentence as the title, the context in the body', () => {
    expect(rows[0]).toMatchObject({
      origin: 'wikinews',
      title:
        'The Houthis claim to have attacked King Khalid International Airport in Riyadh, Saudi Arabia, with a ballistic missile for a third consecutive day.',
      lang: 'en',
      feedTags: ['wikipedia', 'current-events', 'armed-conflicts-and-attacks'],
      textStatus: 'kept',
    });
    expect(rows[0]!.url).toMatch(/^https:\/\/www\.reuters\.com\/world\/middle-east\//);
    expect(rows[0]!.publishedAt.toISOString()).toBe('2026-10-12T00:00:00.000Z');
    expect(rows[0]!.body).toBe(
      'Wikipedia current events, 2026-10-12 · Armed conflicts and attacks › Yemeni civil war › Houthi–Saudi conflict › October 2026 attacks on Saudi Arabia airports\n\n' +
        'The Houthis claim to have attacked King Khalid International Airport in Riyadh, Saudi Arabia, with a ballistic missile for a third consecutive day.\n\nSources: Reuters',
    );
  });

  it('gives every event of both pages its own id', () => {
    const all = [...oct12, ...oct11].map((e) => toArticle(e, fetchedAt).externalId);
    expect(new Set(all).size).toBe(all.length);
  });

  it('keeps the id when editors rewrite the text of an event, so it stays one row', () => {
    const edited = { ...oct12[0]!, text: `${oct12[0]!.text} Saudi Arabia says it intercepted it.` };
    expect(toArticle(edited, fetchedAt).externalId).toBe(rows[0]!.externalId);
  });

  it('gives the same event on another day another id', () => {
    expect(toArticle({ ...oct12[0]!, day: '2026-10-13' }, fetchedAt).externalId).not.toBe(rows[0]!.externalId);
  });

  it('uses the day page as the url of an event with no source, and the text as its id', () => {
    const none = { day: '2026-10-12', section: 'Sports', topics: [], text: 'A team wins a match.', sources: [] };
    const row = toArticle(none, fetchedAt);
    expect(row.url).toBe('https://en.wikipedia.org/wiki/Portal:Current_events/2026_October_12');
    expect(row.body).not.toMatch(/Sources:/);
    expect(row.externalId).not.toBe(toArticle({ ...none, text: 'Another team wins.' }, fetchedAt).externalId);
  });

  it('cuts a long first sentence for the title, and ends it with an ellipsis', () => {
    const long = { ...oct12[0]!, text: `${'word '.repeat(80)}end.` };
    const title = toArticle(long, fetchedAt).title;
    expect(title.length).toBeLessThanOrEqual(200);
    expect(title.endsWith('…')).toBe(true);
  });

  it('uses the fetch time for a page dated in the future', () => {
    expect(toArticle({ ...oct12[0]!, day: '2026-10-14' }, fetchedAt).publishedAt).toEqual(fetchedAt);
  });
});

describe('cleanWikitext', () => {
  it('keeps the shown text of a piped link and the page of a plain one', () => {
    expect(cleanWikitext("[[Democratic Republic of the Congo|Congolese]] [[Joseph Kabila]] ''said'' '''it'''")).toBe(
      'Congolese Joseph Kabila said it',
    );
  });
});

describe('page names', () => {
  it('names the page with the month in English and the day without a leading zero', () => {
    expect(pageTitle(new Date('2026-10-09T05:00:00Z'))).toBe('Portal:Current_events/2026_October_9');
    expect(pageTitle(new Date('2026-12-31T23:59:00Z'))).toBe('Portal:Current_events/2026_December_31');
  });

  it('lists today (UTC) and the days before it, newest first', () => {
    expect(recentDays(new Date('2026-10-13T22:00:00Z'), 3).map(dayKey)).toEqual([
      '2026-10-13',
      '2026-10-12',
      '2026-10-11',
    ]);
    expect(recentDays(new Date('2026-03-01T00:30:00Z'), 2).map(dayKey)).toEqual(['2026-03-01', '2026-02-28']);
  });

  it('asks the API to parse the page as wikitext', () => {
    const u = new URL(parseUrl(new Date('2026-10-13T00:00:00Z')));
    expect(u.searchParams.get('action')).toBe('parse');
    expect(u.searchParams.get('page')).toBe('Portal:Current_events/2026_October_13');
    expect(u.searchParams.get('prop')).toBe('wikitext');
  });
});
