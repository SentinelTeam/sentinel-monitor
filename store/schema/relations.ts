// How tables connect, for Drizzle's relational queries:
//   db.query.stories.findFirst({ with: { scopes: true, items: { with: { tweet: true } } } })
// These don't change the database. The foreign keys live in the table files.

import { relations } from 'drizzle-orm';
import { runs } from './runs';
import {
  chanPosts,
  newsArticles,
  redditCommentSnapshots,
  redditComments,
  redditPostSnapshots,
  redditPosts,
  redditSubreddits,
  tweets,
  twitterAccounts,
} from './sources';
import { stories, storyItems, storyScopes } from './stories';
import { entities, entityMentions } from './entities';
import { eventEntities, eventEvidence, events } from './events';
import { claimEntities, claimEvidence, claims } from './claims';
import { digests } from './digests';
import { itemLabels } from './labels';

// ── sources ─────────────────────────────────────────────────────────────

export const redditSubredditsRelations = relations(redditSubreddits, ({ many }) => ({
  posts: many(redditPosts),
}));

export const redditPostsRelations = relations(redditPosts, ({ one, many }) => ({
  subreddit: one(redditSubreddits, { fields: [redditPosts.subredditId], references: [redditSubreddits.id] }),
  comments: many(redditComments),
  snapshots: many(redditPostSnapshots),
  storyItems: many(storyItems),
}));

export const redditPostSnapshotsRelations = relations(redditPostSnapshots, ({ one }) => ({
  post: one(redditPosts, { fields: [redditPostSnapshots.postId], references: [redditPosts.id] }),
}));

export const redditCommentsRelations = relations(redditComments, ({ one, many }) => ({
  post: one(redditPosts, { fields: [redditComments.postId], references: [redditPosts.id] }),
  snapshots: many(redditCommentSnapshots),
  storyItems: many(storyItems),
}));

export const redditCommentSnapshotsRelations = relations(redditCommentSnapshots, ({ one }) => ({
  comment: one(redditComments, { fields: [redditCommentSnapshots.commentId], references: [redditComments.id] }),
}));

export const twitterAccountsRelations = relations(twitterAccounts, ({ many }) => ({
  tweets: many(tweets),
}));

export const tweetsRelations = relations(tweets, ({ one, many }) => ({
  account: one(twitterAccounts, { fields: [tweets.accountId], references: [twitterAccounts.id] }),
  storyItems: many(storyItems),
}));

export const newsArticlesRelations = relations(newsArticles, ({ many }) => ({
  storyItems: many(storyItems),
}));

export const chanPostsRelations = relations(chanPosts, ({ many }) => ({
  storyItems: many(storyItems),
}));

// ── stories ─────────────────────────────────────────────────────────────

export const storiesRelations = relations(stories, ({ one, many }) => ({
  createdRun: one(runs, { fields: [stories.createdRunId], references: [runs.id] }),
  scopes: many(storyScopes),
  items: many(storyItems),
  events: many(events),
  claims: many(claims),
}));

export const storyScopesRelations = relations(storyScopes, ({ one }) => ({
  story: one(stories, { fields: [storyScopes.storyId], references: [stories.id] }),
  run: one(runs, { fields: [storyScopes.runId], references: [runs.id] }),
}));

// Exactly one of redditPost / redditComment / tweet / newsArticle / chanPost is set.
export const storyItemsRelations = relations(storyItems, ({ one, many }) => ({
  story: one(stories, { fields: [storyItems.storyId], references: [stories.id] }),
  run: one(runs, { fields: [storyItems.runId], references: [runs.id] }),
  redditPost: one(redditPosts, { fields: [storyItems.redditPostId], references: [redditPosts.id] }),
  redditComment: one(redditComments, { fields: [storyItems.redditCommentId], references: [redditComments.id] }),
  tweet: one(tweets, { fields: [storyItems.tweetId], references: [tweets.id] }),
  newsArticle: one(newsArticles, { fields: [storyItems.newsArticleId], references: [newsArticles.id] }),
  chanPost: one(chanPosts, { fields: [storyItems.chanPostId], references: [chanPosts.id] }),
  mentions: many(entityMentions),
  eventEvidence: many(eventEvidence),
  claimEvidence: many(claimEvidence),
}));

// ── entities ────────────────────────────────────────────────────────────

export const entitiesRelations = relations(entities, ({ many }) => ({
  mentions: many(entityMentions),
  events: many(eventEntities),
  claims: many(claimEntities),
  assertedClaims: many(claimEvidence),
  eventsAsPlace: many(events),
}));

export const entityMentionsRelations = relations(entityMentions, ({ one }) => ({
  storyItem: one(storyItems, { fields: [entityMentions.storyItemId], references: [storyItems.id] }),
  entity: one(entities, { fields: [entityMentions.entityId], references: [entities.id] }),
  run: one(runs, { fields: [entityMentions.runId], references: [runs.id] }),
}));

// ── events ──────────────────────────────────────────────────────────────

export const eventsRelations = relations(events, ({ one, many }) => ({
  story: one(stories, { fields: [events.storyId], references: [stories.id] }),
  place: one(entities, { fields: [events.placeEntityId], references: [entities.id] }),
  createdRun: one(runs, { fields: [events.createdRunId], references: [runs.id] }),
  participants: many(eventEntities),
  evidence: many(eventEvidence),
  claims: many(claims),
}));

export const eventEntitiesRelations = relations(eventEntities, ({ one }) => ({
  event: one(events, { fields: [eventEntities.eventId], references: [events.id] }),
  entity: one(entities, { fields: [eventEntities.entityId], references: [entities.id] }),
}));

export const eventEvidenceRelations = relations(eventEvidence, ({ one }) => ({
  event: one(events, { fields: [eventEvidence.eventId], references: [events.id] }),
  storyItem: one(storyItems, { fields: [eventEvidence.storyItemId], references: [storyItems.id] }),
  run: one(runs, { fields: [eventEvidence.runId], references: [runs.id] }),
}));

// ── claims ──────────────────────────────────────────────────────────────

export const claimsRelations = relations(claims, ({ one, many }) => ({
  story: one(stories, { fields: [claims.storyId], references: [stories.id] }),
  event: one(events, { fields: [claims.eventId], references: [events.id] }),
  createdRun: one(runs, { fields: [claims.createdRunId], references: [runs.id] }),
  entities: many(claimEntities),
  evidence: many(claimEvidence),
}));

export const claimEntitiesRelations = relations(claimEntities, ({ one }) => ({
  claim: one(claims, { fields: [claimEntities.claimId], references: [claims.id] }),
  entity: one(entities, { fields: [claimEntities.entityId], references: [entities.id] }),
}));

export const claimEvidenceRelations = relations(claimEvidence, ({ one }) => ({
  claim: one(claims, { fields: [claimEvidence.claimId], references: [claims.id] }),
  storyItem: one(storyItems, { fields: [claimEvidence.storyItemId], references: [storyItems.id] }),
  assertedBy: one(entities, { fields: [claimEvidence.assertedByEntityId], references: [entities.id] }),
  run: one(runs, { fields: [claimEvidence.runId], references: [runs.id] }),
}));

// ── digests ─────────────────────────────────────────────────────────────

export const digestsRelations = relations(digests, ({ one }) => ({
  run: one(runs, { fields: [digests.runId], references: [runs.id] }),
}));

// ── item labels ─────────────────────────────────────────────────────────

export const itemLabelsRelations = relations(itemLabels, ({ one }) => ({
  run: one(runs, { fields: [itemLabels.runId], references: [runs.id] }),
  redditPost: one(redditPosts, { fields: [itemLabels.redditPostId], references: [redditPosts.id] }),
  redditComment: one(redditComments, { fields: [itemLabels.redditCommentId], references: [redditComments.id] }),
  tweet: one(tweets, { fields: [itemLabels.tweetId], references: [tweets.id] }),
  newsArticle: one(newsArticles, { fields: [itemLabels.newsArticleId], references: [newsArticles.id] }),
  chanPost: one(chanPosts, { fields: [itemLabels.chanPostId], references: [chanPosts.id] }),
}));
