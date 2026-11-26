// The shapes of GET /country-leads.
import { z } from 'zod';

// A lead is written by a model from a day's sample of the country's Reddit comments: a claim of commenters, not a fact, and the page says so.
// `related` are the report's own items it adds to (coverage 'related'); a lead the report already covers is never written.
export const CountryLeadRelated = z.strictObject({
  id: z.number().int(), // the analysis queue's id of the kept item
  title: z.string().nullable(),
  summary: z.string(),
  url: z.string().nullable(),
});
// A comment behind a lead: other people's text, so analysts only (the page is).
export const CountryEvidence = z.strictObject({
  id: z.number().int(), // reddit_comments.id
  source: z.string(), // r/brasil
  url: z.string().nullable(),
  excerpt: z.string(),
});
export const CountryLead = z.strictObject({
  id: z.string(),
  headline: z.string(),
  summary: z.string(),
  whyItMatters: z.string(),
  importance: z.number().int(), // 1 to 10, as stage 2 rates an item
  confidence: z.enum(['low', 'medium', 'high']),
  coverage: z.enum(['related', 'new']),
  related: z.array(CountryLeadRelated),
  evidence: z.array(CountryEvidence), // the comments behind it, the ones the model named
});
export const CountryLeads = z.strictObject({
  code: z.string(), // ISO alpha-3
  name: z.string(),
  leads: z.array(CountryLead),
});
export const CountryLeadsResponse = z.strictObject({
  date: z.string(), // the UTC day, YYYY-MM-DD
  dates: z.array(z.string()), // every day that has leads, oldest first: what the page's arrows move between
  countries: z.array(CountryLeads), // the busiest first (by the importance of their best lead); a country with no leads is not in it
});
export type CountryEvidence = z.infer<typeof CountryEvidence>;
export type CountryLeadRelated = z.infer<typeof CountryLeadRelated>;
export type CountryLead = z.infer<typeof CountryLead>;
export type CountryLeads = z.infer<typeof CountryLeads>;
export type CountryLeadsResponse = z.infer<typeof CountryLeadsResponse>;
