// Turn an alert of alerts.json into a news_articles row. Pure: no network, no database.
//
// A message looks like this (lines end in \r\n):
//   Space Weather Message Code: ALTK05
//   Serial Number: 2057
//   Issue Time: 2026 Oct 10 2145 UTC
//
//   ALERT: Geomagnetic K-index of 5
//   Threshold Reached: ...
//   ...
import type { NewsArticleInsert } from '../../../store/schema';
import { SWPC_CONFIG } from './config';
import type { SwpcAlert } from './types';

const DAY_MS = 86_400_000;
// A sentence that ends most messages and says where to read about the scales: it says nothing about this alert.
const SCALE_NOTE =
  /^NOAA Space Weather Scale descriptions can be found at\s*\n\s*www\.swpc\.noaa\.gov\/noaa-scales-explanation\s*$/m;

export interface ParsedAlert {
  code: string; // ALTK05: the message code
  serial: string;
  headline: string; // "ALERT: Geomagnetic K-index of 5"
  kind: string; // "alert", "warning", "extended warning", "watch", "summary", ...
  issued: Date;
  text: string; // the message from the headline on, without the scale note
}

// Lines end in \r\n or \n (both in one message) and many have a space at the end.
const lines = (message: string) => message.replace(/\r\n?/g, '\n').replace(/[ \t]+$/gm, '');

// Null when the message has no code, serial number or headline: not one of the alerts we know.
export function parseAlert(alert: SwpcAlert): ParsedAlert | null {
  const text = lines(alert.message);
  const code = text.match(/^Space Weather Message Code:\s*(\S+)/m)?.[1];
  const serial = text.match(/^Serial Number:\s*(\d+)/m)?.[1];
  const afterIssue = text.split(/^Issue Time:.*$/m)[1];
  const issued = new Date(`${alert.issue_datetime.replace(' ', 'T')}Z`);
  if (!code || !serial || !afterIssue || Number.isNaN(issued.getTime())) return null;

  const body = afterIssue
    .trim()
    .replace(SCALE_NOTE, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  const headline = body.split('\n')[0]?.trim() ?? '';
  if (!headline) return null;
  const kind = (headline.split(':')[0] ?? '').toLowerCase();
  return { code, serial, headline, kind, issued, text: body };
}

// Alerts issued within `maxAgeDays` of now and not in the future.
export const isRecent = (a: ParsedAlert, now: Date) =>
  a.issued <= now && a.issued.getTime() >= now.getTime() - SWPC_CONFIG.maxAgeDays * DAY_MS;

export function toArticle(a: ParsedAlert, fetchedAt: Date): NewsArticleInsert {
  const issuedText = a.issued.toISOString().replace('T', ' ').slice(0, 16);
  return {
    origin: 'swpc',
    // The serial alone is not enough: a continued alert is issued again with the same serial on another day, and a correction
    // reuses it too. Each issue is a different message, so the issue time is part of the id.
    externalId: `${a.code}-${a.serial}-${a.issued.toISOString()}`,
    url: SWPC_CONFIG.pageUrl,
    title: a.headline,
    body: `NOAA SWPC message ${a.code}, serial ${a.serial}, issued ${issuedText} UTC\n\n${a.text}`,
    author: 'NOAA Space Weather Prediction Center',
    lang: 'en',
    feedTags: ['swpc', 'noaa', 'space-weather', 'us-gov', ...(a.kind ? [a.kind.replace(/\s+/g, '-')] : [])],
    publishedAt: a.issued > fetchedAt ? fetchedAt : a.issued,
    collectedAt: fetchedAt,
    // The message is all the text there is: the page every row links to is a description of the products, not of the alert.
    // Without this the article text service would replace the message with that page.
    textStatus: 'kept',
    textReadyAt: fetchedAt,
  };
}
