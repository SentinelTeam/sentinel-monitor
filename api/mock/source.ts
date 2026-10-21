// Mock data for building the reading pages before the API reads the database.
// Titles, tags and the three notable items are real (4–5 Oct 2026); story 60 is real down to its items
// (story-60.ts). Everything else (counts, per-day evidence, most summaries, weak stories, the other
// stories' items) comes from the design handoff's sample data or is generated here, and is marked "mock".
// The data covers the week that ends on 2026-10-05; other dates come back empty.
import type { OutsideItem, StoryItem, TagScore } from '../contract';
import { concentration, dayOf, storyDetail } from '../reports';
import type { Source, StoryBase, StoryRow, WeakRow } from '../source';
import { tag } from '../tags';
import { STORY_60_ITEMS } from './story-60';

const MOCK_DATE = '2026-10-05';
// The days that perDay below refers to, oldest first (each ends at 06:00 UTC on that date).
const MOCK_DAYS = ['2026-09-29', '2026-09-30', '2026-10-01', '2026-10-02', '2026-10-03', '2026-10-04', '2026-10-05'];

interface MockStory {
  id: number;
  title: string;
  summary?: string;
  tags: [string, number][];
  sources: string; // one letter per independent source: n = news feed, s = subreddit or X account
  perDay: number[]; // evidence per day of MOCK_DAYS
  first: string;
  last: string;
}

// Adapted from the design handoff (since deleted from the repo).
const STORIES: MockStory[] = [
  {
    id: 101,
    title: 'US to send third aircraft carrier toward Iran',
    tags: [
      ['country:IRN', 10],
      ['military', 10],
      ['country:USA', 10],
    ],
    sources: 'nnnnss',
    perDay: [0, 0, 0, 0, 0, 4, 5],
    first: '2026-10-04T08:12:00Z',
    last: '2026-10-05T04:51:00Z',
    summary: 'A US official told Al Jazeera that the United States plans to send a third aircraft carrier toward Iran.',
  },
  {
    id: 102,
    title: 'Ethiopian federal forces recapture Mekele from Tigrayan rebels',
    tags: [
      ['military', 10],
      ['country:ETH', 10],
    ],
    sources: 'nnnnsss',
    perDay: [2, 3, 4, 6, 8, 5, 3],
    first: '2026-09-27T10:00:00Z',
    last: '2026-10-05T03:20:00Z',
    summary:
      'Critical Threats reported that Ethiopian federal forces and the allied Tigray Peace Force captured Mekele on October 3 after retaking its airport and entering from the east. Tigray Defense Forces reportedly withdrew from the city and positions to its south without substantial resistance, while federal forces also reversed most rebel gains in the Afar region.',
  },
  {
    id: 103,
    title: 'Iran keeps Strait of Hormuz closed amid wartime trade disruption',
    tags: [
      ['country:IRN', 9],
      ['finance', 7],
      ['military', 6],
    ],
    sources: 'nnnnnssss',
    perDay: [3, 5, 4, 6, 4, 5, 3],
    first: '2026-09-28T09:30:00Z',
    last: '2026-10-05T02:10:00Z',
  },
  {
    id: 104,
    title: 'Hegseth recruits Musk, Luckey and Gingrich for Pentagon warfare initiative',
    tags: [
      ['ai', 9],
      ['military', 8],
      ['country:USA', 8],
    ],
    sources: 'ns',
    perDay: [0, 0, 0, 0, 0, 1, 2],
    first: '2026-10-04T11:00:00Z',
    last: '2026-10-05T01:44:00Z',
    summary:
      'Mock summary. Defense Secretary Pete Hegseth has brought Elon Musk, Palmer Luckey and Newt Gingrich into a Pentagon initiative on future warfare, according to two reports.',
  },
  {
    id: 105,
    title: 'Iranian rial hits reported record low under U.S. blockade',
    tags: [
      ['country:IRN', 9],
      ['finance', 8],
    ],
    sources: 'nsss',
    perDay: [0, 1, 2, 3, 4, 3, 2],
    first: '2026-10-02T07:40:00Z',
    last: '2026-10-05T00:58:00Z',
  },
  {
    id: 106,
    title: 'Trump names Jay Clayton to lead US federal AI task force',
    tags: [
      ['ai', 8],
      ['country:USA', 7],
    ],
    sources: 'nnnnss',
    perDay: [0, 0, 1, 0, 2, 3, 5],
    first: '2026-10-01T13:00:00Z',
    last: '2026-10-05T05:32:00Z',
    summary:
      'Mock summary. President Trump named Jay Clayton to lead a new federal task force on artificial intelligence, according to five sources.',
  },
  {
    id: 107,
    title: 'Houthis claim missile and drone strikes on two Saudi Aramco facilities',
    tags: [
      ['country:IRN', 8],
      ['military', 7],
      ['country:SAU', 7],
    ],
    sources: 'nnssss',
    perDay: [1, 0, 2, 0, 3, 2, 2],
    first: '2026-09-28T16:00:00Z',
    last: '2026-10-04T23:10:00Z',
  },
  {
    id: 108,
    title: 'Mock: Ukrainian drone units strike Russian airfield in Kursk region',
    tags: [
      ['military', 8],
      ['country:UKR', 8],
      ['country:RUS', 7],
      ['ai', 5],
    ],
    sources: 'nsss',
    perDay: [1, 0, 2, 1, 3, 2, 3],
    first: '2026-09-28T20:00:00Z',
    last: '2026-10-05T04:05:00Z',
  },
  {
    id: 109,
    title: 'North Korea tests AI-enabled intermediate-range missile from Wonsan',
    tags: [
      ['ai', 8],
      ['military', 8],
      ['country:PRK', 7],
    ],
    sources: 'nns',
    perDay: [0, 0, 0, 0, 0, 1, 2],
    first: '2026-10-04T09:00:00Z',
    last: '2026-10-05T02:56:00Z',
  },
  {
    id: 110,
    title: 'Memory executives forecast RAM shortage through 2028',
    tags: [
      ['ai', 8],
      ['finance', 6],
    ],
    sources: 'nssss',
    perDay: [2, 1, 3, 2, 1, 2, 5],
    first: '2026-09-29T08:00:00Z',
    last: '2026-10-05T05:05:00Z',
    summary:
      'Mock summary. Memory chip executives forecast that RAM supply will stay short through 2028 as AI data-centre demand absorbs output.',
  },
  {
    id: 111,
    title: 'Police investigate suspected Iran-linked plot near RAF Fairford',
    tags: [
      ['country:IRN', 8],
      ['country:GBR', 7],
      ['extremism', 6],
    ],
    sources: 'nns',
    perDay: [0, 0, 0, 1, 2, 3, 4],
    first: '2026-10-02T12:00:00Z',
    last: '2026-10-04T22:40:00Z',
  },
  {
    id: 112,
    title: 'Mock: ransomware group claims breach of Danish regional hospital network',
    tags: [
      ['cyber', 8],
      ['country:DNK', 7],
    ],
    sources: 'nns',
    perDay: [0, 0, 0, 0, 2, 3, 3],
    first: '2026-10-03T10:00:00Z',
    last: '2026-10-05T03:48:00Z',
    summary:
      'Mock summary. A ransomware group claimed a breach of a Danish regional hospital network; the region confirmed an IT outage.',
  },
  {
    id: 113,
    title: 'Mock: CISA adds actively exploited VPN gateway flaw to its known-exploited list',
    tags: [
      ['cyber', 7],
      ['country:USA', 5],
    ],
    sources: 'nnss',
    perDay: [1, 2, 1, 0, 0, 1, 2],
    first: '2026-09-29T15:00:00Z',
    last: '2026-10-05T00:12:00Z',
  },
  {
    id: 114,
    title: 'Mock: Russian forces press assaults near Pokrovsk',
    tags: [
      ['military', 7],
      ['country:UKR', 7],
      ['country:RUS', 6],
    ],
    sources: 'nssss',
    perDay: [2, 2, 1, 3, 2, 2, 1],
    first: '2026-09-29T07:00:00Z',
    last: '2026-10-05T05:15:00Z',
  },
  {
    id: 115,
    title: 'Mock: EU AI Office opens consultation on general-purpose model code',
    tags: [['ai', 7]],
    sources: 'nnss',
    perDay: [0, 3, 1, 0, 0, 1, 2],
    first: '2026-09-30T09:00:00Z',
    last: '2026-10-04T21:30:00Z',
    summary:
      'Mock summary. The EU AI Office opened a consultation on a code of practice for general-purpose AI models.',
  },
  {
    id: 116,
    title: 'Mock: French ministry links protest call-outs to inauthentic accounts',
    tags: [
      ['country:FRA', 7],
      ['disinfo', 7],
    ],
    sources: 'ns',
    perDay: [0, 0, 0, 1, 1, 1, 2],
    first: '2026-10-02T10:00:00Z',
    last: '2026-10-04T20:05:00Z',
  },
  {
    id: 117,
    title: 'Mock: IAEA says inspectors still denied access to Fordow',
    tags: [
      ['country:IRN', 7],
      ['nuclear', 7],
    ],
    sources: 'nnnn',
    perDay: [1, 0, 2, 0, 1, 1, 1],
    first: '2026-09-28T11:00:00Z',
    last: '2026-10-04T19:40:00Z',
  },
  {
    id: 118,
    title: 'Mock: Iran executes two men convicted of spying for Israel',
    tags: [
      ['country:IRN', 7],
      ['country:ISR', 6],
    ],
    sources: 'ns',
    perDay: [0, 0, 0, 0, 0, 1, 1],
    first: '2026-10-04T07:00:00Z',
    last: '2026-10-04T18:22:00Z',
  },
  {
    id: 119,
    title: 'Mock: RSF shells outskirts of El Obeid',
    tags: [
      ['military', 7],
      ['country:SDN', 7],
    ],
    sources: 'nss',
    perDay: [2, 1, 2, 1, 1, 1, 1],
    first: '2026-09-27T09:00:00Z',
    last: '2026-10-04T17:50:00Z',
  },
  {
    id: 120,
    title: 'Mock: Senate committee advances AI chip export bill',
    tags: [
      ['ai', 7],
      ['country:USA', 7],
    ],
    sources: 'nn',
    perDay: [0, 0, 2, 1, 0, 0, 1],
    first: '2026-10-01T14:00:00Z',
    last: '2026-10-04T16:30:00Z',
  },
  {
    id: 121,
    title: 'Mock: Taiwan tightens export checks on advanced AI servers',
    tags: [
      ['ai', 7],
      ['finance', 7],
      ['country:TWN', 6],
    ],
    sources: 'nn',
    perDay: [0, 1, 0, 1, 0, 1, 1],
    first: '2026-09-30T08:00:00Z',
    last: '2026-10-04T15:12:00Z',
  },
  {
    id: 122,
    title: 'Mock: pro-Russian group claims DDoS on Italian ministry websites',
    tags: [
      ['cyber', 6],
      ['country:ITA', 6],
      ['country:RUS', 5],
    ],
    sources: 'ss',
    perDay: [0, 0, 0, 0, 3, 2, 0],
    first: '2026-10-03T08:00:00Z',
    last: '2026-10-04T05:40:00Z',
  },
];

// Story 60 is real: its row is derived from its items, like the database source will do.
const STORY_60: StoryBase = {
  id: 60,
  title: 'France closes hundreds of high schools amid destructive student protests',
  summary:
    'France will fully or partly suspend lessons at 400–500 high schools over security concerns, Education Minister Edouard Geffray said, with 24 schools reportedly burned or ransacked since the student movement began. BBC Russian reported that dozens of school employees and hundreds of police officers were injured as protests over poor school conditions descended into arson and violence. Teachers and other education workers reportedly joined some student blockades alongside civil service unions and firefighters.',
  status: 'open',
  firstSeen: '2026-10-01T22:08:02.000Z',
  lastSeen: '2026-10-04T20:00:55.000Z',
  tags: scored([
    ['country:FRA', 8],
    ['extremism', 8],
    ['disinfo', 6],
  ]),
};

const WEAK: { id: number; title: string; source: string; time: string; tags: [string, number][] }[] = [
  {
    id: 901,
    title: 'Mock: reports of internet outages across Tabriz',
    source: 'r/iran',
    time: '2026-10-05T05:10:00Z',
    tags: [['country:IRN', 6]],
  },
  {
    id: 902,
    title: 'Mock: tanker reportedly turned back near Bandar Abbas',
    source: '@shipwatch_osint',
    time: '2026-10-05T03:41:00Z',
    tags: [
      ['country:IRN', 7],
      ['military', 5],
    ],
  },
  {
    id: 903,
    title: 'Mock: video said to show Tigrayan fighters leaving Adigrat',
    source: 'r/Ethiopia',
    time: '2026-10-05T04:02:00Z',
    tags: [
      ['military', 7],
      ['country:ETH', 6],
    ],
  },
  {
    id: 904,
    title: 'Mock: claimed leak of benchmarks for an upcoming open-weight model',
    source: 'r/LocalLLaMA',
    time: '2026-10-05T05:47:00Z',
    tags: [['ai', 7]],
  },
  {
    id: 905,
    title: 'Mock: startup says it trained a large model entirely on domestic chips',
    source: '@ai_newsdesk',
    time: '2026-10-05T02:15:00Z',
    tags: [['ai', 6]],
  },
  {
    id: 906,
    title: 'Mock: students call for national blockade on Tuesday',
    source: 'r/france',
    time: '2026-10-05T00:31:00Z',
    tags: [['country:FRA', 6]],
  },
  {
    id: 907,
    title: 'Mock: credential dump allegedly from a regional German utility',
    source: '@breachwatch',
    time: '2026-10-05T01:09:00Z',
    tags: [['cyber', 6]],
  },
  {
    id: 908,
    title: 'Mock: video said to show an AI-guided drone swarm test',
    source: 'r/CredibleDefense',
    time: '2026-10-05T04:20:00Z',
    tags: [
      ['ai', 7],
      ['military', 7],
    ],
  },
  {
    id: 909,
    title: 'Mock: state lawmakers draft rules on AI in hiring decisions',
    source: 'r/politics',
    time: '2026-10-05T03:30:00Z',
    tags: [
      ['ai', 7],
      ['country:USA', 6],
    ],
  },
  {
    id: 910,
    title: 'Mock: analyst note says memory prices rose again this quarter',
    source: 'r/hardware',
    time: '2026-10-02T03:02:00Z',
    tags: [
      ['ai', 7],
      ['finance', 6],
    ],
  },
];

// Real items (score, source, text, reason and tags as triage labeled them); ids and times are approximate.
const OUTSIDE: OutsideItem[] = [
  {
    id: 'reddit_post:mock-1',
    kind: 'reddit_post',
    source: 'r/europrivacy',
    sourceType: 'social',
    url: null,
    publishedAt: '2026-10-05T02:40:00.000Z',
    score: 8,
    tags: [],
    text: 'Chat control: EU states want to legalize comprehensive mass scans indirectly',
    reason: 'Reports leaked EU documents allegedly outlining administrative routes to broad private-message scanning.',
  },
  {
    id: 'tweet:mock-2',
    kind: 'tweet',
    source: '@criticalthreats',
    sourceType: 'social',
    url: null,
    publishedAt: '2026-10-04T23:55:00.000Z',
    score: 8,
    tags: ['military', 'country:UKR', 'country:RUS'].map(tag),
    text: 'Ukrainian forces continued their long-range strike campaign against missile and drone launch sites in Russia.',
    reason: 'Reports 157 Russian drone launches and Ukrainian strikes against Russian launch infrastructure.',
  },
  {
    id: 'reddit_post:mock-3',
    kind: 'reddit_post',
    source: 'r/europrivacy',
    sourceType: 'social',
    url: null,
    publishedAt: '2026-09-29T21:18:00.000Z',
    score: 7,
    tags: [],
    text: 'The sixth political trilogue on ChatControl 2.0 takes place today, September 29, 2026.',
    reason:
      'Reports a current EU trilogue on proposed ChatControl legislation, a significant surveillance-policy development.',
  },
];

function scored(tags: [string, number][]): TagScore[] {
  return tags.map(([id, relevance]) => ({ ...tag(id), relevance })).sort((a, b) => b.relevance - a.relevance);
}

const iso = (t: string) => new Date(t).toISOString();
const inWindow = (t: string, w: { start: Date; end: Date }) => new Date(t) >= w.start && new Date(t) < w.end;

function mockRow(s: MockStory): StoryRow & { perDayByDate: Map<string, number> } {
  const perDayByDate = new Map(MOCK_DAYS.map((d, i) => [d, s.perDay[i] ?? 0]));
  return {
    id: s.id,
    title: s.title,
    summary: s.summary ?? null,
    tags: scored(s.tags),
    firstSeen: iso(s.first),
    lastSeen: iso(s.last),
    newsSources: [...s.sources].filter((c) => c === 'n').length,
    socialSources: [...s.sources].filter((c) => c === 's').length,
    evidence: s.perDay.reduce((a, b) => a + b, 0),
    evidencePerDay: [],
    concentration: null,
    perDayByDate,
  };
}

function story60Row(): StoryRow & { perDayByDate: Map<string, number> } {
  const detail = storyDetail(STORY_60, STORY_60_ITEMS);
  const perDayByDate = new Map<string, number>();
  for (const i of STORY_60_ITEMS)
    if (i.role === 'evidence')
      perDayByDate.set(dayOf(i.publishedAt), (perDayByDate.get(dayOf(i.publishedAt)) ?? 0) + 1);
  const { status: _status, support, items: _items, ...base } = detail;
  return {
    ...base,
    newsSources: support.newsSources,
    socialSources: support.socialSources,
    evidence: support.evidence,
    evidencePerDay: [],
    concentration: concentration(support.bySource, support.items),
    perDayByDate,
  };
}

// Items for the mock stories' pages: one per evidence count, spread over their days and sources.
function mockItems(s: MockStory): StoryItem[] {
  const sources = [...s.sources].map((c, i) =>
    c === 'n'
      ? { source: `mock-feed-${i + 1}`, sourceType: 'news' as const, kind: 'news_article' as const }
      : { source: `r/mock_${i + 1}`, sourceType: 'social' as const, kind: 'reddit_post' as const },
  );
  const items: StoryItem[] = [];
  s.perDay.forEach((n, d) => {
    for (let k = 0; k < n; k++) {
      const src = sources[items.length % sources.length]!;
      const day = MOCK_DAYS[d]!;
      // spread over the day that ends at 06:00 on `day`
      const at = new Date(new Date(`${day}T06:00:00Z`).getTime() - 86_400_000 + (k + 1) * (86_400_000 / (n + 1)));
      items.push({
        id: `${src.kind}:mock-${s.id}-${items.length + 1}`,
        kind: src.kind,
        role: 'evidence',
        source: src.source,
        sourceType: src.sourceType,
        text: `Mock item ${items.length + 1}: the item's headline or opening text appears here.`,
        url: null,
        publishedAt: at.toISOString(),
        note: 'Mock note: what this item added to the story.',
        thread: null,
      });
    }
  });
  return items;
}

export const mockSource: Source = {
  name: 'mock',

  async latestDate() {
    return MOCK_DATE;
  },

  async stories(w) {
    return [...STORIES.map(mockRow), story60Row()]
      .map(({ perDayByDate, ...row }) => ({ ...row, evidencePerDay: w.days.map((d) => perDayByDate.get(d) ?? 0) }))
      .filter((row) => row.evidencePerDay.some((n) => n > 0));
  },

  async weak(w) {
    return WEAK.filter((s) => inWindow(s.time, w)).map((s): WeakRow => ({
      id: s.id,
      title: s.title,
      source: s.source,
      sourceType: s.source.startsWith('@') || s.source.startsWith('r/') ? 'social' : 'news',
      lastSeen: iso(s.time),
      tags: scored(s.tags),
    }));
  },

  async outside(w) {
    return OUTSIDE.filter((o) => inWindow(o.publishedAt, w));
  },

  async story(id) {
    if (id === STORY_60.id) return { story: STORY_60, items: STORY_60_ITEMS };
    const weak = WEAK.find((x) => x.id === id);
    if (weak) {
      const sourceType = weak.source.startsWith('@') || weak.source.startsWith('r/') ? 'social' : 'news';
      return {
        story: {
          id,
          title: weak.title,
          summary: null,
          status: 'open',
          firstSeen: iso(weak.time),
          lastSeen: iso(weak.time),
          tags: scored(weak.tags),
        },
        items: [
          {
            id: `${sourceType === 'news' ? 'news_article' : 'reddit_post'}:mock-${id}`,
            kind: sourceType === 'news' ? 'news_article' : 'reddit_post',
            role: 'evidence',
            source: weak.source,
            sourceType,
            text: `Mock item: ${weak.title}`,
            url: null,
            publishedAt: iso(weak.time),
            note: 'Mock note: the only item so far, so this story is weak.',
            thread: null,
          },
        ],
      };
    }
    const s = STORIES.find((x) => x.id === id);
    if (!s) return null;
    const row = mockRow(s);
    return {
      story: {
        id: s.id,
        title: s.title,
        summary: row.summary,
        status: 'open',
        firstSeen: row.firstSeen,
        lastSeen: row.lastSeen,
        tags: row.tags,
      },
      items: mockItems(s),
    };
  },
};
