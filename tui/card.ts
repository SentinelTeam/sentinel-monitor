// A point or a storyline as an image to share: a page the size of a phone screen (4:5, what X shows whole on a phone), with the
// headline, the text, the best sources and Sentinel's marks, in the style of the research briefs (cream, orange, a condensed black
// headline). No date and no digest on it: a card is posted when it fits, not when it was written. This file writes the page's HTML;
// local.ts has a browser draw it (renderCard). Pure: no files, no browser.
import * as f from '../frontend/lib/format';
import type { Row } from './rows';

export const CARD_WIDTH = 1080; // CSS pixels; drawn at twice that
export const CARD_HEIGHT = 1350;

// What the card says about Sentinel. The footer of every card.
export const CARD_HANDLE = '@XriskFYI';
export const CARD_SITE = 'blog.sentinel-team.org';

export interface Card {
  kicker: string; // the desk: "Military"
  headline: string;
  text: string;
  sources: string[]; // "Reuters · news", the best few
}

// One source of the card: where it is from and what kind of thing it is.
export function sourceLine(it: { source: string; kind: keyof typeof f.ITEM_KIND_LABEL }): string {
  return `${f.sourceName(it.source)} · ${f.ITEM_KIND_LABEL[it.kind]}`;
}

// The card of a row: the point or storyline it belongs to when it has one (rows.ts fills `card` as it fills `keep`), else the item itself.
export function cardOf(row: Row): Card {
  if (row.card) return row.card;
  return { kicker: row.section ?? '', headline: row.title, text: row.summary, sources: row.source ? [row.source] : [] };
}

const escape = (s: string): string =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const oneLine = (s: string): string => s.replace(/\s+/g, ' ').trim();

// A longer headline is set smaller, so three or four lines of it fit.
export function headlineSize(headline: string): number {
  const n = headline.length;
  return n <= 36 ? 112 : n <= 64 ? 92 : n <= 96 ? 76 : 64;
}

// The text, cut to what the page has room for under the headline: at the end of a sentence when one falls late enough, else at a word.
export function fitText(text: string, max: number): string {
  const flat = oneLine(text);
  if (flat.length <= max) return flat;
  const room = flat.slice(0, max);
  const sentence = Math.max(room.lastIndexOf('. '), room.lastIndexOf('? '), room.lastIndexOf('! '));
  if (sentence > max * 0.55) return room.slice(0, sentence + 1);
  const word = room.lastIndexOf(' ');
  return `${room.slice(0, word > max * 0.6 ? word : max - 1).replace(/[,;:]$/, '')}…`;
}

// A small deterministic random source, so one card is drawn the same every time and two cards differ a little.
function random(seed: string): () => number {
  let h = 2166136261;
  for (const c of seed) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return () => {
    h = Math.imul(h ^ (h >>> 15), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    return ((h ^= h >>> 16) >>> 0) / 4294967296;
  };
}

// The brief's ornaments in orange: a stream of thin lines across the top, a disc, a faint great arc, a few targets and stars, dust,
// and waves along the foot. All thin or pale, so the text over them stays easy to read.
function art(seed: string): string {
  const rnd = random(seed);
  const W = CARD_WIDTH;
  const H = CARD_HEIGHT;
  const parts: string[] = [];
  const stream = Array.from({ length: 26 }, (_, i) => {
    const y = 110 + i * 3.2;
    return `<path d="M-40 ${y + 40} C 320 ${y - 30}, 640 ${y + 90}, ${W + 40} ${y - 60}"/>`;
  });
  parts.push(`<g fill="none" stroke="#FF5A36" stroke-width="1.1" opacity=".5">${stream.join('')}</g>`);
  parts.push(`<circle cx="${W - 150}" cy="186" r="62" fill="#FF5A36"/>`);
  parts.push(
    `<circle cx="${W + 160}" cy="${H / 2 + 60}" r="640" fill="none" stroke="#FF5A36" stroke-width="1" opacity=".22"/>`,
  );
  const target = (x: number, y: number) =>
    `<g fill="none" stroke="#FF5A36" stroke-width="1.2"><circle cx="${x}" cy="${y}" r="5" fill="#FF5A36" stroke="none"/><circle cx="${x}" cy="${y}" r="12"/><circle cx="${x}" cy="${y}" r="19"/><circle cx="${x}" cy="${y}" r="26" opacity=".6"/></g>`;
  const star = (x: number, y: number, r: number) =>
    `<g stroke="#FF5A36" stroke-width="1.4"><path d="M${x} ${y - r}V${y + r}M${x - r} ${y}H${x + r}"/><path d="M${x - r / 2} ${y - r / 2}L${x + r / 2} ${y + r / 2}M${x + r / 2} ${y - r / 2}L${x - r / 2} ${y + r / 2}" opacity=".6"/></g>`;
  // The margins and the gaps, where the text is not: between the wordmark and the disc, by the foot, and in the right margin.
  parts.push(target(460 + rnd() * 220, 30 + rnd() * 12), target(W - 100 - rnd() * 30, H - 150 - rnd() * 40));
  parts.push(star(W - 100, 680 + rnd() * 120, 20), star(36 + rnd() * 12, H - 300 - rnd() * 120, 16));
  const dust = Array.from({ length: 46 }, () => {
    const x = rnd() * W;
    const y = rnd() * H;
    return `<circle cx="${x.toFixed(0)}" cy="${y.toFixed(0)}" r="${(1.2 + rnd() * 1.6).toFixed(1)}"/>`;
  });
  parts.push(`<g fill="#FF5A36" opacity=".65">${dust.join('')}</g>`);
  const waves = Array.from({ length: 7 }, (_, i) => {
    const y = H - 62 + i * 8;
    let d = `M-20 ${y}`;
    for (let x = -20; x < W + 40; x += 56) d += ` q 14 -7 28 0 t 28 0`;
    return `<path d="${d}"/>`;
  });
  parts.push(`<g fill="none" stroke="#FF5A36" stroke-width="1" opacity=".45">${waves.join('')}</g>`);
  parts.push(`<path d="M${W - 70} 0V${H}" stroke="#FF5A36" stroke-width="1" opacity=".35"/>`);
  return `<svg class="art" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">${parts.join('')}</svg>`;
}

// What the page has room for: its height less the wordmark, the kicker, the headline, the rule, the sources and the foot, in lines
// of text. The headline's lines are estimated from its length (the display face is narrow: about a third of its size per letter).
const TEXT_SIZE = 31;
const TEXT_LINE = TEXT_SIZE * 1.42;
export function textBudget(headline: string, size: number, sources: number): { lines: number; chars: number } {
  const headlineLines = Math.max(1, Math.ceil((headline.length * size * 0.33) / 864));
  const taken = 148 + 58 + 130 + 20 + headlineLines * size * 0.96 + 75 + (sources ? 60 + sources * 35 : 0) + 88;
  const lines = Math.max(4, Math.floor((CARD_HEIGHT - taken) / TEXT_LINE));
  return { lines, chars: lines * 60 }; // about 60 letters to a line
}

// The page. The display face comes from Google Fonts when the machine is online, else the condensed sans the machine has.
export function cardHtml(card: Card): string {
  const size = headlineSize(card.headline);
  const sources = card.sources.slice(0, 3).map((s) => `<li>${escape(s)}</li>`);
  const room = textBudget(card.headline, size, sources.length);
  const text = fitText(card.text, room.chars);
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>${escape(card.headline)}</title>
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Bebas+Neue&family=IBM+Plex+Sans:wght@400;500;600&family=IBM+Plex+Mono:wght@500&display=block" rel="stylesheet">
<style>
:root { --bg: #FBF8F1; --orange: #FF5A36; --ink: #1B1B1B; --ink2: #4B4945; }
html, body { margin: 0; width: ${CARD_WIDTH}px; height: ${CARD_HEIGHT}px; overflow: hidden; background: var(--bg); }
body { position: relative; color: var(--ink); font-family: 'IBM Plex Sans', 'Ubuntu Sans', 'Liberation Sans', Arial, sans-serif; -webkit-font-smoothing: antialiased; }
.display { font-family: 'Bebas Neue', 'Nimbus Sans Narrow', 'Liberation Sans Narrow', 'Arial Narrow', 'TeX Gyre Heros Cn', sans-serif; font-weight: 700; text-transform: uppercase; }
.art { position: absolute; inset: 0; }
.frame { position: absolute; inset: 0; padding: 76px 128px 72px 88px; display: flex; flex-direction: column; }
.brand { font-size: 58px; line-height: 1; letter-spacing: .05em; word-spacing: .18em; }
.kicker { margin-top: 104px; font-size: 21px; font-weight: 600; letter-spacing: .22em; text-transform: uppercase; color: var(--orange); }
h1 { margin: 20px 0 0; font-size: ${size}px; line-height: .96; letter-spacing: .012em; overflow-wrap: anywhere; }
.rule { width: 120px; height: 7px; background: var(--orange); margin: 36px 0 32px; flex: none; }
.text { flex: 0 1 auto; max-height: ${Math.round(room.lines * TEXT_LINE)}px; overflow: hidden; } /* whole lines: what does not fit is cut at a line */
.text p { margin: 0; font-size: ${TEXT_SIZE}px; line-height: ${TEXT_LINE}px; }
.sources { flex: none; padding-top: 40px; }
.sources .label { font-size: 17px; font-weight: 600; letter-spacing: .3em; text-transform: uppercase; color: var(--orange); margin-bottom: 12px; }
.sources ul { margin: 0; padding: 0; list-style: none; }
.sources li { font-family: 'IBM Plex Mono', 'Ubuntu Mono', 'Liberation Mono', monospace; font-weight: 500; font-size: 21px; line-height: 1.65; color: var(--ink2); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.sources li::before { content: ''; display: inline-block; width: 9px; height: 9px; border-radius: 50%; background: var(--orange); margin-right: 16px; vertical-align: middle; }
.foot { flex: none; margin-top: auto; padding-top: 22px; border-top: 2px solid var(--ink); display: flex; justify-content: space-between; align-items: baseline; font-size: 22px; }
.foot b { font-weight: 600; }
.foot span { color: var(--orange); font-weight: 600; letter-spacing: .02em; }
</style></head>
<body>
${art(card.headline)}
<div class="frame">
  <div class="display brand">Sentinel Research</div>
  ${card.kicker ? `<div class="kicker">${escape(card.kicker)}</div>` : ''}
  <h1 class="display">${escape(card.headline)}</h1>
  <div class="rule"></div>
  <div class="text"><p>${escape(text)}</p></div>
  ${sources.length ? `<div class="sources"><div class="label">Sources</div><ul>${sources.join('')}</ul></div>` : ''}
  <div class="foot"><b>${escape(CARD_HANDLE)}</b><span>${escape(CARD_SITE)}</span></div>
</div>
</body></html>
`;
}
