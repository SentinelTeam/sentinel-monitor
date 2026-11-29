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
  headline: string;
  text: string;
  sources: CardSource[]; // the best few
}
export interface CardSource {
  label: string; // "Reuters · news"
  url: string | null; // shown under it, without its scheme
}

// One source of the card: where it is from, what kind of thing it is, and its address.
export function cardSource(it: {
  source: string;
  kind: keyof typeof f.ITEM_KIND_LABEL;
  url: string | null;
}): CardSource {
  return { label: `${f.sourceName(it.source)} · ${f.ITEM_KIND_LABEL[it.kind]}`, url: it.url };
}
// An address as the card shows it: no scheme, no "www.", no closing slash. It is to be read, not followed.
export const shownUrl = (url: string): string => url.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '');

// The card of a row: the point or storyline it belongs to when it has one (rows.ts fills `card` as it fills `keep`), else the item itself.
export function cardOf(row: Row): Card {
  if (row.card) return row.card;
  return {
    headline: row.title,
    text: row.summary,
    sources: row.source ? [{ label: row.source, url: row.url ?? row.discussionUrl }] : [],
  };
}

// The card as a text to edit before it is drawn (Shift+I): the headline, a blank line, the text, then its sources one to a line
// after "Sources:", each as its label and, after " | ", its address. parseCardText reads it back.
export function cardText(card: Card): string {
  const sources = card.sources.map((s) => `- ${s.label}${s.url ? ` | ${s.url}` : ''}`);
  return `${oneLine(card.headline)}\n\n${card.text.trim()}\n\nSources:\n${sources.join('\n')}\n`;
}

// A card from its text (cardText), as edited: the first paragraph is the headline, the rest up to "Sources:" the text, and each line
// after it a source. Throws when there is no headline.
export function parseCardText(text: string): Card {
  const lines = text.split(/\r?\n/);
  let at = -1;
  for (const [i, l] of lines.entries()) if (/^sources:\s*$/i.test(l)) at = i;
  const body = (at === -1 ? lines : lines.slice(0, at)).join('\n').trim();
  if (!body) throw new Error('The card needs a headline on its first line: nothing drawn');
  const [headline, ...rest] = body.split(/\n\s*\n/);
  const sources = (at === -1 ? [] : lines.slice(at + 1))
    .map((l) => l.replace(/^\s*[-*]\s+/, '').trim())
    .filter(Boolean)
    .map((l): CardSource => {
      const bar = l.lastIndexOf(' | ');
      if (bar === -1) return { label: l, url: null };
      return { label: l.slice(0, bar).trim(), url: l.slice(bar + 3).trim() || null };
    });
  return { headline: oneLine(headline!), text: rest.join('\n\n').trim(), sources };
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

// The brief's ornaments in orange, all thin or pale so the text over them stays easy to read. Every card has a thin stream of lines
// between the wordmark and the headline, the disc, a faint great arc, a few targets and stars, and dust; the foot alternates between
// seven motifs, chosen by the headline, so a run of cards does not all look the same.
const O = '#FF5A36';
const W = CARD_WIDTH;
const H = CARD_HEIGHT;
const group = (inner: string, attrs: string): string => `<g ${attrs}>${inner}</g>`;

// Waves along the foot, as on the banner.
function waves(): string {
  const lines = Array.from({ length: 7 }, (_, i) => {
    const y = H - 62 + i * 8;
    let d = `M-20 ${y}`;
    for (let x = -20; x < W + 40; x += 56) d += ` q 14 -7 28 0 t 28 0`;
    return `<path d="${d}"/>`;
  });
  return group(lines.join(''), `fill="none" stroke="${O}" stroke-width="1" opacity=".45"`);
}
// The banner's tent: a fan of lines from a mast, small, in the foot's left corner below the footer's rule.
function tent(): string {
  const ax = 150;
  const ay = H - 175;
  const lines = Array.from({ length: 26 }, (_, i) => {
    const bx = -140 + i * 28;
    return `<path d="M${ax} ${ay} Q ${ax + (bx - ax) * 0.25} ${H - 40} ${bx} ${H + 4}"/>`;
  });
  return (
    group(lines.join(''), `fill="none" stroke="${O}" stroke-width="1.1" opacity=".8"`) +
    `<path d="M${ax} 0V${ay}" stroke="${O}" stroke-width="1.2" opacity=".5"/>`
  );
}
// A radar: quarter arcs from the lower right corner, one pale sweep, a few echoes on it.
function radar(): string {
  const cx = W + 30;
  const cy = H + 30;
  const R = 720;
  const arcs = Array.from({ length: 11 }, (_, i) => `<circle cx="${cx}" cy="${cy}" r="${140 + i * 62}"/>`);
  const rad = (deg: number) => (deg * Math.PI) / 180;
  const at = (deg: number, r: number) =>
    `${(cx + r * Math.cos(rad(deg))).toFixed(1)} ${(cy + r * Math.sin(rad(deg))).toFixed(1)}`;
  const wedge = `<path d="M${cx} ${cy} L${at(200, R)} A${R} ${R} 0 0 1 ${at(226, R)} Z" fill="${O}" opacity=".05"/>`;
  const edge = `<path d="M${cx} ${cy} L${at(226, R)}" stroke="${O}" stroke-width="1.4" opacity=".55"/>`;
  const echoes = [
    [205, 330],
    [214, 560],
    [221, 690],
  ].map(([deg, r]) => `<circle cx="${at(deg!, r!).replace(' ', '" cy="')}" r="4.5" fill="${O}"/>`);
  return (
    group(arcs.join(''), `fill="none" stroke="${O}" stroke-width="1" opacity=".25"`) + wedge + edge + echoes.join('')
  );
}
// Contour lines of some terrain, in from the right edge and the lower left corner.
function contours(): string {
  const ring = (cx: number, cy: number, R: number, phase: number) => {
    let d = '';
    for (let k = 0; k <= 72; k++) {
      const t = (k / 72) * Math.PI * 2;
      const r = R * (1 + 0.13 * Math.sin(3 * t + phase) + 0.06 * Math.sin(5 * t - phase) + 0.04 * Math.sin(8 * t));
      d += `${k ? 'L' : 'M'}${(cx + r * Math.cos(t)).toFixed(1)} ${(cy + r * Math.sin(t)).toFixed(1)}`;
    }
    return `<path d="${d}Z"/>`;
  };
  const right = Array.from({ length: 11 }, (_, i) => ring(W + 60, 640, 70 + i * 40, 0.6));
  const corner = Array.from({ length: 9 }, (_, i) => ring(-40, H + 20, 90 + i * 44, 2.1));
  return group([...right, ...corner].join(''), `fill="none" stroke="${O}" stroke-width="1" opacity=".4"`);
}
// A globe's lines: a sphere in the lower right, mostly off the page.
function graticule(): string {
  const cx = W + 90;
  const cy = H - 250;
  const r = 280;
  const rad = (deg: number) => (deg * Math.PI) / 180;
  const meridians = [15, 35, 55, 75].map(
    (deg) => `<ellipse cx="${cx}" cy="${cy}" rx="${(r * Math.cos(rad(deg))).toFixed(1)}" ry="${r}"/>`,
  );
  const parallels = [-60, -30, 0, 30, 60].map((deg) => {
    const rx = r * Math.cos(rad(deg));
    return `<ellipse cx="${cx}" cy="${(cy + r * Math.sin(rad(deg))).toFixed(1)}" rx="${rx.toFixed(1)}" ry="${(rx * 0.22).toFixed(1)}"/>`;
  });
  const lines = `<circle cx="${cx}" cy="${cy}" r="${r}" stroke-width="1.4"/><line x1="${cx}" y1="${cy - r}" x2="${cx}" y2="${cy + r}"/>`;
  return group(
    lines + meridians.join('') + parallels.join(''),
    `fill="none" stroke="${O}" stroke-width="1" opacity=".38"`,
  );
}
// A seismograph's trace along the foot, with one burst.
function seismograph(rnd: () => number): string {
  const y = H - 40;
  let d = `M-10 ${y}`;
  for (let x = 0; x <= W + 10; x += 6) {
    const burst = x > 170 && x < 430 ? Math.sin(((x - 170) / 260) * Math.PI) ** 0.6 : 0;
    d += ` L${x} ${(y + (rnd() * 2 - 1) * (2 + burst * 34)).toFixed(1)}`;
  }
  return `<path d="${d}" fill="none" stroke="${O}" stroke-width="1.4" opacity=".85"/>`;
}
// A halftone: dots that grow coarser toward the foot.
function halftone(): string {
  const dots: string[] = [];
  for (let y = H - 190; y < H; y += 17) {
    const t = (y - (H - 190)) / 190;
    for (let x = 8; x < W; x += 17) dots.push(`<circle cx="${x}" cy="${y}" r="${(0.5 + t * t * 4.2).toFixed(2)}"/>`);
  }
  return group(dots.join(''), `fill="${O}" opacity=".55"`);
}
const FEET: ((rnd: () => number) => string)[] = [
  waves,
  () => tent() + waves(),
  () => radar() + waves(),
  () => contours() + waves(),
  () => graticule() + waves(),
  seismograph,
  halftone,
];

function art(seed: string): string {
  const rnd = random(seed);
  const parts: string[] = [];
  const stream = Array.from({ length: 12 }, (_, i) => {
    const y = 134 + i * 2.4;
    return `<path d="M-40 ${y + 10} C 320 ${y - 6}, 640 ${y + 16}, ${W + 40} ${y - 18}"/>`;
  });
  parts.push(group(stream.join(''), `fill="none" stroke="${O}" stroke-width="1" opacity=".45"`));
  parts.push(`<circle cx="${W - 150}" cy="126" r="50" fill="${O}"/>`);
  parts.push(
    `<circle cx="${W + 160}" cy="${H / 2 + 60}" r="640" fill="none" stroke="${O}" stroke-width="1" opacity=".22"/>`,
  );
  const target = (x: number, y: number) =>
    `<g fill="none" stroke="${O}" stroke-width="1.2"><circle cx="${x}" cy="${y}" r="5" fill="${O}" stroke="none"/><circle cx="${x}" cy="${y}" r="12"/><circle cx="${x}" cy="${y}" r="19"/><circle cx="${x}" cy="${y}" r="26" opacity=".6"/></g>`;
  const star = (x: number, y: number, r: number) =>
    `<g stroke="${O}" stroke-width="1.4"><path d="M${x} ${y - r}V${y + r}M${x - r} ${y}H${x + r}"/><path d="M${x - r / 2} ${y - r / 2}L${x + r / 2} ${y + r / 2}M${x + r / 2} ${y - r / 2}L${x - r / 2} ${y + r / 2}" opacity=".6"/></g>`;
  // The margins and the gaps, where the text is not: between the wordmark and the disc, by the foot, and in the right margin.
  parts.push(target(460 + rnd() * 220, 30 + rnd() * 12), target(W - 100 - rnd() * 30, H - 150 - rnd() * 40));
  parts.push(star(W - 100, 680 + rnd() * 120, 20), star(36 + rnd() * 12, H - 300 - rnd() * 120, 16));
  const dust = Array.from({ length: 46 }, () => {
    const x = rnd() * W;
    const y = rnd() * H;
    return `<circle cx="${x.toFixed(0)}" cy="${y.toFixed(0)}" r="${(1.2 + rnd() * 1.6).toFixed(1)}"/>`;
  });
  parts.push(group(dust.join(''), `fill="${O}" opacity=".65"`));
  parts.push(FEET[Math.floor(rnd() * FEET.length)]!(rnd));
  parts.push(`<path d="M${W - 70} 0V${H}" stroke="${O}" stroke-width="1" opacity=".35"/>`);
  return `<svg class="art" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">${parts.join('')}</svg>`;
}

// What the page has room for: its height less the wordmark, the headline, the rule, the sources and the foot, in lines
// of text. The headline's lines are estimated from its length (the display face is narrow: about a third of its size per letter).
const TEXT_SIZE = 31;
const TEXT_LINE = TEXT_SIZE * 1.42;
export function textBudget(headline: string, size: number, sources: number): { lines: number; chars: number } {
  const headlineLines = Math.max(1, Math.ceil((headline.length * size * 0.33) / 864));
  const taken = 148 + 40 + 64 + headlineLines * size * 0.96 + 75 + (sources ? 60 + sources * 64 : 0) + 88;
  const lines = Math.max(4, Math.floor((CARD_HEIGHT - taken) / TEXT_LINE));
  return { lines, chars: lines * 60 }; // about 60 letters to a line
}

// The page. The display face comes from Google Fonts when the machine is online, else the condensed sans the machine has.
export function cardHtml(card: Card): string {
  const size = headlineSize(card.headline);
  const sources = card.sources
    .slice(0, 3)
    .map((s) => `<li>${escape(s.label)}${s.url ? `<small>${escape(shownUrl(s.url))}</small>` : ''}</li>`);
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
.brand { font-size: 40px; line-height: 1; letter-spacing: .06em; word-spacing: .08em; }
.brand span { color: var(--orange); }
h1 { margin: 64px 0 0; font-size: ${size}px; line-height: .96; letter-spacing: .012em; overflow-wrap: anywhere; }
.rule { width: 120px; height: 7px; background: var(--orange); margin: 36px 0 32px; flex: none; }
.text { flex: 0 1 auto; max-height: ${Math.round(room.lines * TEXT_LINE)}px; overflow: hidden; } /* whole lines: what does not fit is cut at a line */
.text p { margin: 0; font-size: ${TEXT_SIZE}px; line-height: ${TEXT_LINE}px; }
.sources { flex: none; padding-top: 40px; }
.sources .label { font-size: 17px; font-weight: 600; letter-spacing: .3em; text-transform: uppercase; color: var(--orange); margin-bottom: 12px; }
.sources ul { margin: 0; padding: 0; list-style: none; }
.sources li { position: relative; padding-left: 26px; margin-bottom: 10px; font-family: 'IBM Plex Mono', 'Ubuntu Mono', 'Liberation Mono', monospace; font-weight: 500; font-size: 21px; line-height: 1.3; color: var(--ink); }
.sources li::before { content: ''; position: absolute; left: 0; top: 9px; width: 9px; height: 9px; border-radius: 50%; background: var(--orange); }
.sources small { display: block; font-size: 17px; font-weight: 400; color: var(--ink2); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.foot { flex: none; margin-top: auto; padding-top: 22px; border-top: 2px solid var(--ink); display: flex; justify-content: space-between; align-items: baseline; font-size: 22px; }
.foot b { font-weight: 600; }
.foot span { color: var(--orange); font-weight: 600; letter-spacing: .02em; }
</style></head>
<body>
${art(card.headline)}
<div class="frame">
  <div class="display brand">Sentinel <span>Research</span></div>
  <h1 class="display">${escape(card.headline)}</h1>
  <div class="rule"></div>
  <div class="text"><p>${escape(text)}</p></div>
  ${sources.length ? `<div class="sources"><div class="label">Sources</div><ul>${sources.join('')}</ul></div>` : ''}
  <div class="foot"><b>${escape(CARD_HANDLE)}</b><span>${escape(CARD_SITE)}</span></div>
</div>
</body></html>
`;
}
