// Is this text English? Decided from the text alone, because what is embedded is the text, not the feed: a tweet's `lang` is the language
// of the original post while the stage 2 summary is English, and a Russian feed has a Russian title in front of an English summary.
// (An audit on 2026-10-23 of 60 items found 22 of 30 "not English" by a 21-word list to be English headlines, and 306 items excluded
// by a feed's tag whose summary was English.)
// English when at least 95% of the letters are Latin and common English words are at least 10% of the words. A Russian or Hindi title in
// front of an English summary fails the first test, on purpose: the item is then partly in another language, and nothing here fixes that.
const EN_WORDS = new Set(
  `the and of to in that for with said says on by is was are were as at from it be this have has had not but or its his her their will would
  can could also after before over about more than they he she who which when been into out up new one two says amid between against during
  under other all any some what where while there then our you your we`.split(/\s+/),
);

export function isEnglish(text: string): boolean {
  const letters = text.match(/\p{L}/gu) ?? [];
  if (letters.length === 0) return false;
  const latin = letters.filter((c) => /\p{Script=Latin}/u.test(c)).length;
  if (latin / letters.length < 0.95) return false;
  const words = text.toLowerCase().match(/\p{L}+/gu) ?? []; // whole words: an accented word must not split into pieces that look like "or" or "as"
  return words.length > 0 && words.filter((w) => EN_WORDS.has(w)).length / words.length >= 0.1;
}
