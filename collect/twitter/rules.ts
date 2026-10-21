// What decides how often an account is polled, and how a username or a list name is read. Shared by the collector (scheduler.ts),
// the seed (seed.ts) and the settings API (api/twitter.ts), so they cannot disagree.
// frontend/settings/twitter.ts keeps a copy of listNameOf (the page names a list in the address of a request);
// collect/twitter/tests/rules.test.ts fails if the two drift apart.

// Tiers come from the lists (docs/designs/twitter-collector.html, figure 2). An account takes its highest tier.
const TIER_0 = new Set(['signal', 'whitehouse', 'osint']);
const TIER_1 = new Set([
  'russia-ukraine-nato',
  'biorisk',
  'econ',
  'venezuela',
  'climate',
  'mainstream-us-media',
  'us-politics-commentators',
  'agriculture',
  'solar-storms',
  'cyber',
  'baltic-sea',
  'natural-disasters',
  'general-tech',
  'forecasting',
  'ai-industry-and-safety',
  'freight',
  'ai',
  'ai-og',
  'ai-autonomous-agents-mvp',
]);

export type Tier = 0 | 1 | 2;

export function tierOf(lists: string[]): Tier {
  return lists.some((l) => TIER_0.has(l)) ? 0 : lists.some((l) => TIER_1.has(l)) ? 1 : 2;
}

// Interval range per tier, in seconds: the poll interval adapts to how much an account posts, but stays inside its tier's range.
export const TIER_BOUNDS: Record<number, [number, number]> = {
  0: [5 * 60, 30 * 60],
  1: [15 * 60, 6 * 3600],
  2: [30 * 60, 24 * 3600],
};

// Where a new account starts, inside the tier's range. They adapt from the first polls on.
export const INTERVAL_SECONDS: Record<number, number> = { 0: 15 * 60, 1: 3600, 2: 6 * 3600 };

// An existing interval moved into a tier's range, for an account whose lists changed its tier.
export function clampInterval(seconds: number, tier: number): number {
  const [min, max] = TIER_BOUNDS[tier] ?? TIER_BOUNDS[2]!;
  return Math.min(max, Math.max(min, seconds));
}

const USERNAME = /^[A-Za-z0-9_]{1,15}$/;

// Usernames pasted one per line, or separated by commas or spaces. "@name", "x.com/name" and "twitter.com/name" are accepted.
// Repeats (in any capitalisation) are dropped. `invalid` keeps what could not be read, as typed.
export function parseUsernames(text: string): { valid: string[]; invalid: string[] } {
  const valid: string[] = [];
  const invalid: string[] = [];
  const seen = new Set<string>();
  for (const raw of text.split(/[\s,;]+/)) {
    if (!raw) continue;
    const name = raw
      .replace(/^(https?:\/\/)?(www\.)?(x|twitter)\.com\//i, '')
      .replace(/[/?#].*$/, '')
      .replace(/^@/, '');
    if (!USERNAME.test(name)) invalid.push(raw);
    else if (!seen.has(name.toLowerCase())) {
      seen.add(name.toLowerCase());
      valid.push(name);
    }
  }
  return { valid, invalid };
}

// "AI Safety" → "ai-safety". Underscores stay: the old tool's lists have them (ca_users). Null when nothing usable is left.
export function listNameOf(text: string): string | null {
  const name = text
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '-')
    .replace(/[^a-z0-9_-]/g, '')
    .replace(/^[-_]+|[-_]+$/g, '');
  return name || null;
}
