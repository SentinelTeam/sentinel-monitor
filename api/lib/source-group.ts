// The group a source belongs to when a digest is read by source: a news feed is its own group ("rss:ecns", "gdelt"); every Twitter
// account is one group, every subreddit another, every 4chan board another. The pages name the groups; the API finds the items of one.
export const sourceGroupKey = (source: string): string =>
  source.startsWith('r/') ? 'Reddit' : source.startsWith('@') ? 'X' : source.startsWith('4chan/') ? '4chan' : source;
