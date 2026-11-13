// Checking a report's citations against what the run really retrieved. The model cites with keys: [n12] an item of ours, [w3] a web page.
// A key the run never showed the model is an invention (or a slip) and is taken out; a report is never trusted for what it cites.
import type { Found } from '../lib/lookup';
import type { Evidence } from './tools';

const CITE = /\[([ncptxw]\d+)\]/g;

export type CitedItem = Found & { cited: boolean };
export type CitedPage = { key: string; title: string; url: string; description: string; cited: boolean };

export interface Report {
  text: string;
  items: CitedItem[]; // every item the run showed the model, the cited ones marked
  web: CitedPage[]; // every web page the run showed the model, the cited ones marked
  removed: number; // citations taken out because the run never retrieved what they name
}

export function cleanReport(text: string, evidence: Evidence): Report {
  const cited = new Set<string>();
  let removed = 0;
  const clean = text
    .replace(CITE, (whole, key: string) => {
      if (evidence.items.has(key) || evidence.web.has(key)) {
        cited.add(key);
        return whole;
      }
      removed++;
      return '';
    })
    .replace(/\(\s*\)/g, '') // a removed marker may leave "()" behind
    .replace(/[ \t]+([.,;:!?])/g, '$1') // and a space before the punctuation
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
  return {
    text: clean,
    items: [...evidence.items.values()].map((i) => ({ ...i, cited: cited.has(i.key) })),
    web: [...evidence.web.values()].map((w) => ({
      key: w.key,
      title: w.title,
      url: w.url,
      description: w.description,
      cited: cited.has(w.key),
    })),
    removed,
  };
}
