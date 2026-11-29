// The card's faces (card.ts), embedded in its page so that drawing it asks nothing of the network: Bebas Neue for the headline, IBM Plex
// Sans for the text and IBM Plex Mono for the sources, as .woff2 files of fonts/ (the latin and latin-ext subsets Google Fonts serves;
// both under the SIL Open Font License, see the LICENSE files there), read once and written into the page as data: addresses.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const FOLDER = fileURLToPath(new URL('./fonts/', import.meta.url));
const LATIN =
  'U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD';
const LATIN_EXT =
  'U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C4, U+2113, U+2C60-2C7F, U+A720-A7FF';
// IBM Plex Sans is one variable file for the weights the card uses (400 to 600); the others are one weight each.
const FACES: { family: string; file: string; weight: string }[] = [
  { family: 'Bebas Neue', file: 'bebas-neue', weight: '400' },
  { family: 'IBM Plex Sans', file: 'ibm-plex-sans', weight: '400 600' },
  { family: 'IBM Plex Mono', file: 'ibm-plex-mono', weight: '500' },
];

let faces: string | undefined;
// The @font-face rules of the card's page, each face in its two subsets.
export function fontFaces(): string {
  faces ??= FACES.flatMap(({ family, file, weight }) =>
    [
      ['latin', LATIN],
      ['latin-ext', LATIN_EXT],
    ].map(([subset, range]) => {
      const data = readFileSync(`${FOLDER}${file}-${subset}.woff2`).toString('base64');
      return `@font-face { font-family: '${family}'; font-style: normal; font-weight: ${weight}; font-display: block; src: url(data:font/woff2;base64,${data}) format('woff2'); unicode-range: ${range}; }`;
    }),
  ).join('\n');
  return faces;
}
