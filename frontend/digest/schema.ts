// The shape of digests.content. The writer validates against it before saving;
// the page can trust it when reading.
import countries from 'i18n-iso-countries';
import { z } from 'zod';

export const DigestItem = z.strictObject({
  kind: z.enum(['news_article', 'reddit_post', 'reddit_comment', 'tweet']),
  source: z.string(), // feed origin, r/<subreddit> or @<author>
  text: z.string(), // title, or the start of the body for comments
  url: z.string().nullable(),
  publishedAt: z.string(),
  note: z.string().nullable(), // what this item adds (from the story update)
});

export const DigestStory = z.strictObject({
  storyId: z.number(),
  title: z.string(),
  summary: z.string().nullable(),
  relevance: z.number(), // 1–10, for this desk
  sources: z.number(), // independent sources behind the story
  evidence24h: z.number(),
  firstSeen: z.string(),
  lastSeen: z.string(),
  items: z.array(DigestItem), // the most recent evidence, at most 5
});

export const DigestDesk = z.strictObject({
  scope: z.string(), // country:IRN, ai, military, ...
  label: z.string(), // Iran, AI, Military, ...
  new: z.array(DigestStory),
  moved: z.array(DigestStory),
  weak: z.array(DigestStory),
});

export const DigestContent = z.strictObject({
  date: z.string(), // YYYY-MM-DD (UTC)
  generatedAt: z.string(),
  windowHours: z.number(),
  desks: z.array(DigestDesk),
});

export type DigestContent = z.infer<typeof DigestContent>;
export type DigestDesk = z.infer<typeof DigestDesk>;
export type DigestStory = z.infer<typeof DigestStory>;

// "country:IRN" → "Iran", "ai" → "AI", "biosecurity" → "Biosecurity".
const regionNames = new Intl.DisplayNames(['en'], { type: 'region' });
const TOPIC_LABELS: Record<string, string> = { ai: 'AI', disinfo: 'Disinformation' };

export function deskLabel(scope: string): string {
  if (scope.startsWith('country:')) {
    const alpha2 = countries.alpha3ToAlpha2(scope.slice(8));
    return (alpha2 && regionNames.of(alpha2)) || scope.slice(8);
  }
  return TOPIC_LABELS[scope] ?? scope.charAt(0).toUpperCase() + scope.slice(1);
}
