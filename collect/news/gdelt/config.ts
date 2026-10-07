// GDELT GKG (Global Knowledge Graph): a file of every news article GDELT saw, published every 15 minutes.
// Ported from usul (fetch/src/gdelt/config.ts).

export const GDELT_CONFIG = {
  // Names the newest 15-minute files; its third line is the GKG zip.
  lastUpdateUrl: 'https://data.gdeltproject.org/gdeltv2/lastupdate.txt',

  // Seconds to wait after reading lastupdate.txt before downloading. GDELT lists a file a little before it can be read
  // everywhere, and the older tools (usul, eye-of-sauron) wait 30 s too. See "Why it waits" in the README.
  waitAfterListingSeconds: 30,

  // Minutes between downloads (GDELT publishes a file this often), and the wait after a failed run.
  pollMinutes: 15,
  retryMinutes: 5,

  // A file holds thousands of articles, so we keep only the ones that mention mass casualties.
  // This is the one place a collector drops items for relevance: see docs/designs/news-parity.md.
  minKilled: 100,
  minWounded: 1000,

  // Articles dated further than this from now are dropped.
  maxDaysOld: 15,

  // Hosts that only produce noise.
  badHosts: [
    'www.washingtonpost.com',
    'www.youtube.com',
    'www.naturalnews.com',
    'facebook.com',
    'm.facebook.com',
    'www.bignewsnetwork.com',
  ],
};
