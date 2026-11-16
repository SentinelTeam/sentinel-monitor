// Scoring a finished research run without a model: what can be checked mechanically (docs/designs/deep-research.md, "accurate"). Whether the
// report is *right* needs a person; these numbers say whether it is *sourced* and whether it found what a person said it should find.
import type { Report } from './cite';

export interface Expected {
  ids?: number[]; // analyzable_items ids an analyst says a good answer must find (the numbers in the keys: n20643726 is 20643726)
}

export interface Score {
  sentences: number; // sentences of the report that state something (headings and very short lines left out)
  citedSentences: number; // of those, how many end with at least one key
  citationCoverage: number; // citedSentences / sentences, 0 to 1 (1 when there are none)
  removedCitations: number; // keys the model wrote that the run never retrieved (taken out): invented or mistaken
  itemsShown: number;
  itemsCited: number;
  webShown: number;
  webCited: number;
  // Only when the analyst gave expected ids:
  expectedFound?: number; // how many of them the run showed the model
  expectedCited?: number; // how many the report cites
  expectedTotal?: number;
}

const CITE = /\[[ncptxwd]\d+\]/g; // for taking keys out of a sentence
const HAS_CITE = /\[[ncptxwd]\d+\]/; // for asking whether a sentence has one

// The statements of a report: lines that are not headings, split into sentences, ignoring fragments of fewer than 5 words.
export function sentencesOf(text: string): string[] {
  return text
    .split('\n')
    .filter((l) => l.trim() && !l.trim().startsWith('#'))
    .map((l) => l.replace(/^\s*[-*]\s+/, ''))
    .flatMap((l) => l.split(/(?<=[.!?\]])\s+(?=[A-Z“"(*[])/))
    .filter((s) => s.replace(CITE, '').trim().split(/\s+/).length >= 5);
}

export function scoreRun(report: Report, expected: Expected = {}): Score {
  const sentences = sentencesOf(report.text);
  const cited = sentences.filter((s) => HAS_CITE.test(s));
  const score: Score = {
    sentences: sentences.length,
    citedSentences: cited.length,
    citationCoverage: sentences.length ? cited.length / sentences.length : 1,
    removedCitations: report.removed,
    itemsShown: report.items.length,
    itemsCited: report.items.filter((i) => i.cited).length,
    webShown: report.web.length,
    webCited: report.web.filter((w) => w.cited).length,
  };
  if (expected.ids?.length) {
    const idOf = (key: string) => Number(key.slice(1));
    const shown = new Set(report.items.map((i) => idOf(i.key)));
    const citedIds = new Set(report.items.filter((i) => i.cited).map((i) => idOf(i.key)));
    score.expectedTotal = expected.ids.length;
    score.expectedFound = expected.ids.filter((id) => shown.has(id)).length;
    score.expectedCited = expected.ids.filter((id) => citedIds.has(id)).length;
  }
  return score;
}
