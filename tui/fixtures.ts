// Small answers of the API, for the tests of the rows. Each is checked against the contract (api/contract.ts), so a shape that changes fails here.
import { Digest, MapCountryResponse, MapResponse, PossiblyNewResponse, WeeklyDigest } from '../api/contract';

const item = (n: number, importance: number, title: string | null) => ({
  kind: 'news_article' as const,
  source: `rss:feed${n}`,
  title,
  url: `https://example.org/${n}`,
  discussionUrl: null,
  publishedAt: `2026-11-2${n % 5}T14:57:00.000Z`,
  summary: `Summary of item ${n}: something happened, and here is what it was.`,
  importance,
  reason: `Reason ${n}: it could escalate.`,
  scopes: ['military'],
});

export const digest = Digest.parse({
  id: 7,
  date: '2026-11-24',
  createdAt: '2026-11-25T06:10:00.000Z',
  report: {
    version: 1,
    date: '2026-11-24',
    window: { start: '2026-11-23T06:00:00.000Z', end: '2026-11-24T06:00:00.000Z' },
    generatedAt: '2026-11-25T06:10:00.000Z',
    summary: 'The day in brief.',
    top: ['military.1'],
    sections: [
      {
        desk: 'military',
        label: 'Military',
        points: [
          {
            id: 'military.1',
            headline: 'Strikes reported',
            text: 'Several outlets report strikes.',
            items: ['101', '102'],
          },
          { id: 'military.2', headline: 'Alert raised', text: 'Cities raise their alert.', items: ['102', '103'] },
        ],
      },
      {
        desk: 'ai',
        label: 'AI',
        points: [{ id: 'ai.1', headline: 'A model is released', text: 'A lab releases a model.', items: ['104'] }],
      },
    ],
    items: {
      '101': item(1, 9, 'Strikes on\n  the capital'),
      '102': item(2, 8, 'Second report of strikes'),
      '103': item(3, 6, null),
      '104': { ...item(4, 5, 'A new model'), kind: 'reddit_post', discussionUrl: 'https://reddit.com/r/x/4' },
    },
    counts: { items: 4, points: 3, sections: 2 },
  },
});

const weeklyItem = (n: number, importance: number, url: string | null) => ({
  key: `7/${n}`,
  kind: 'news_article' as const,
  source: `rss:feed${n}`,
  title: `Item ${n}`,
  url,
  discussionUrl: null,
  publishedAt: '2026-11-24T10:00:00.000Z',
  importance,
});

export const weekly = WeeklyDigest.parse({
  id: 3,
  weekEnd: '2026-11-24',
  createdAt: '2026-11-25T07:00:00.000Z',
  report: {
    version: 1,
    weekEnd: '2026-11-24',
    days: [{ date: '2026-11-24', digestId: 7 }],
    generatedAt: '2026-11-25T07:00:00.000Z',
    summary: 'The week in brief.',
    summaryClaims: [
      { text: 'Strikes went on.', sources: ['7/103', '7/102'] },
      { text: 'Alerts were raised.', sources: ['7/102', '7/999'] },
    ],
    top: ['military.1'],
    sections: [
      {
        desk: 'military',
        label: 'Military',
        storylines: [
          {
            id: 'military.1',
            headline: 'A week of strikes',
            text: 'Strikes went on all week. Cities raised their alert.',
            claims: [
              { text: 'Strikes went on all week.', sources: ['7/102'] },
              { text: 'Cities raised their alert.', sources: ['7/103', '7/102'] },
            ],
            severity: 9,
            regions: ['Iran', 'Israel', 'Iraq'],
            sources: { news: 3, tweets: 1, reddit: 0, names: ['rss:feed1'] },
            dates: ['2026-11-24'],
            points: [
              { digestId: 7, pointId: 'military.1' },
              { digestId: 7, pointId: 'military.2' },
            ],
          },
        ],
      },
      {
        desk: 'country:IRN',
        label: 'Iran',
        storylines: [
          {
            id: 'country:IRN.1',
            headline: "Iran's talks stall, again",
            text: 'The talks stalled.',
            dates: ['2026-11-24'],
            points: [{ digestId: 7, pointId: 'military.2' }],
          },
        ],
      },
    ],
    counts: { days: 1, points: 2, storylines: 2, sections: 2 },
  },
  points: {
    '7/military.1': {
      date: '2026-11-24',
      headline: 'Strikes reported',
      sources: { news: 2, tweets: 0, reddit: 0, chan: 0 },
      items: [weeklyItem(101, 6, null), weeklyItem(102, 8, 'https://example.org/102')],
    },
    '7/military.2': {
      date: '2026-11-24',
      headline: 'Alert raised',
      sources: { news: 2, tweets: 0, reddit: 0, chan: 0 },
      items: [weeklyItem(102, 8, 'https://example.org/102'), weeklyItem(103, 9, 'https://example.org/103')],
    },
  },
});

const country = (code: string, name: string, level: 'low' | 'medium' | 'high' | 'critical', maxImportance: number) => ({
  code,
  numeric: null,
  name,
  items: maxImportance * 3,
  level,
  maxImportance,
  sources: 1,
  headline: `${name} headline`,
});

export const map = MapResponse.parse({
  days: 7,
  criticalSources: 3,
  criticalDays: 2,
  countries: [
    country('FRA', 'France', 'low', 4),
    country('IRN', 'Iran', 'critical', 10),
    country('USA', 'United States', 'high', 8),
    country('ISR', 'Israel', 'high', 9),
  ],
});

const mapItem = (id: number) => ({
  id,
  kind: 'tweet' as const,
  source: '@someone',
  title: null,
  summary: `What tweet ${id} says, in the model's words.`,
  importance: 7,
  publishedAt: '2026-11-24T09:30:00.000Z',
  url: `https://x.com/someone/status/${id}`,
  discussionUrl: null,
});

export const iran = MapCountryResponse.parse({
  days: 7,
  country: 'IRN',
  name: 'Iran',
  place: null,
  places: [],
  items: [mapItem(101), mapItem(205)],
});

export const possiblyNew = PossiblyNewResponse.parse({
  days: 7,
  share: 0.05,
  minImportance: 6,
  baselineDays: 30,
  items: [
    { ...mapItem(301), similarity: 0.412, nearest: mapItem(12) },
    { ...mapItem(302), similarity: 0.5, nearest: null },
  ],
});
