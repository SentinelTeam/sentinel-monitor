// What GDELT's GKG file looks like, and what we make of each line.
//
// The file (GKG 2.1) is published every 15 minutes: one article per line, 27 tab-separated columns.
// Column reference: https://data.gdeltproject.org/documentation/GDELT-Global_Knowledge_Graph_Codebook-V2.1.pdf
// We read four of the 27.

export const GKG_COLUMN_COUNT = 27;

// Where the columns we read are in a line (0-based).
export const GKG_COLUMN = {
  date: 1, // when GDELT saw the article, UTC, written YYYYMMDDHHMMSS (e.g. 20261006164500)
  url: 4, // the article's URL (GDELT calls it DocumentIdentifier)
  counts: 5, // "KILL#157#…;WOUND#3#…": numbers GDELT found next to words like kill or wound, with their places
  extras: 26, // a small XML string with, among other things, <PAGE_TITLE>
} as const;

// The four columns as text, exactly as they are in the file.
export interface GkgRecord {
  date: string;
  url: string;
  counts: string;
  extras: string;
}

// An article that passed the casualty cut, with its fields parsed.
export interface GkgNode {
  title: string;
  link: string;
  date: Date;
  killed: number;
  wounded: number;
}
