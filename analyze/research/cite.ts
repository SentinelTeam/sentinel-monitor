// Checking a report's citations against what the run really retrieved. The model cites with keys: [n12] an item of ours, [w3] a web page,
// [d4] something a person wrote in a discussion. A key the run never showed the model is an invention (or a slip) and is taken out; a report is
// never trusted for what it cites. A [d4] may only stand in the section of the report for what people say: what nobody reviewed is kept apart
// from the sourced answer, so a [d4] anywhere else is taken out too.
import type { Found } from '../lib/lookup';
import type { Evidence } from './tools';

const CITE = /\[([ncptxwd]\d+)\]/g;
// The heading of the one section where discussions may be cited (the orchestrator's prompt names it).
const PEOPLE = /^##\s+What people are saying/im;

export type CitedItem = Found & { cited: boolean };
export type CitedPage = { key: string; title: string; url: string; description: string; cited: boolean };
export type CitedTalk = {
  key: string;
  kind: string;
  source: string;
  author: string | null;
  title: string | null;
  text: string;
  url: string | null;
  publishedAt: string;
  cited: boolean;
};

export interface Report {
  text: string;
  items: CitedItem[]; // every item the run showed the model, the cited ones marked
  web: CitedPage[]; // every web page the run showed the model, the cited ones marked
  talk: CitedTalk[]; // every discussion post the run showed the model, the cited ones marked
  removed: number; // citations taken out because the run never retrieved what they name
  misplaced: number; // [d..] marks taken out because they stood outside the section for what people say
}

// The citation check on its own: which keys the text may cite (those the run retrieved), and what it came to. `have` is the keys of what was shown.
export interface KeySets {
  items: ReadonlySet<string>;
  web: ReadonlySet<string>;
  talk: ReadonlySet<string>;
}

// `talkAnywhere`: a [d..] may stand anywhere, not only under "What people are saying" (an answer to a question has no sections); a key the run never
// retrieved is still taken out.
export function checkCitations(
  text: string,
  have: KeySets,
  options: { talkAnywhere?: boolean } = {},
): { text: string; cited: Set<string>; removed: number; misplaced: number } {
  const cited = new Set<string>();
  let removed = 0;
  let misplaced = 0;
  // The section for what people say runs from its heading to the next heading.
  const from = PEOPLE.exec(text)?.index ?? Infinity;
  const next = from === Infinity ? -1 : text.slice(from + 2).search(/^##\s/m);
  const to = next < 0 ? Infinity : from + 2 + next;
  const clean = text
    .replace(CITE, (whole, key: string, at: number) => {
      if (key.startsWith('d')) {
        if (!have.talk.has(key)) {
          removed++;
          return '';
        }
        if (!options.talkAnywhere && (at < from || at >= to)) {
          misplaced++;
          return '';
        }
        cited.add(key);
        return whole;
      }
      if (have.items.has(key) || have.web.has(key)) {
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
  return { text: clean, cited, removed, misplaced };
}

export function cleanReport(text: string, evidence: Evidence): Report {
  const {
    text: clean,
    cited,
    removed,
    misplaced,
  } = checkCitations(text, {
    items: new Set(evidence.items.keys()),
    web: new Set(evidence.web.keys()),
    talk: new Set(evidence.talk.keys()),
  });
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
    talk: [...evidence.talk.values()].map((t) => ({
      key: t.key,
      kind: t.kind,
      source: t.source,
      author: t.author,
      title: t.title,
      text: t.text,
      url: t.url,
      publishedAt: t.publishedAt,
      cited: cited.has(t.key),
    })),
    removed,
    misplaced,
  };
}

// A person's edit of a finished report, checked by the same rules as the model's text: what the run retrieved is the report's own lists (every item,
// page and post the model was shown), so a key outside them is taken out, and a [d..] outside the section for what people say too.
// The lists stay, with `cited` worked out again; `removed` and `misplaced` are what this check took out.
export function recheckReport(report: Pick<Report, 'items' | 'web' | 'talk'>, text: string): Report {
  const {
    text: clean,
    cited,
    removed,
    misplaced,
  } = checkCitations(text, {
    items: new Set(report.items.map((i) => i.key)),
    web: new Set(report.web.map((w) => w.key)),
    talk: new Set(report.talk.map((t) => t.key)),
  });
  return {
    text: clean,
    items: report.items.map((i) => ({ ...i, cited: cited.has(i.key) })),
    web: report.web.map((w) => ({ ...w, cited: cited.has(w.key) })),
    talk: report.talk.map((t) => ({ ...t, cited: cited.has(t.key) })),
    removed,
    misplaced,
  };
}
