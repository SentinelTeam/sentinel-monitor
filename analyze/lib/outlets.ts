// The good outlets: the news sites the team takes as a good source for a point of the report. A point that lists none of them gets a
// better source searched for (analyze/steps/better-sources.ts). To change the list, edit it here: one site per line, without "www.";
// a site covers its subdomains (bbc.com covers www.bbc.com and feeds.bbc.com).
export const GOOD_OUTLETS: string[] = [
  // news agencies
  'reuters.com',
  'apnews.com',
  'afp.com',
  'interfax.ru',
  'aa.com.tr',
  'kyodonews.net',
  'yna.co.kr',
  'cna.com.tw',
  // international
  'bbc.com',
  'bbc.co.uk',
  'aljazeera.com',
  'dw.com',
  'france24.com',
  'rfi.fr',
  'bloomberg.com',
  'ft.com',
  'economist.com',
  'theguardian.com',
  // United States
  'nytimes.com',
  'washingtonpost.com',
  'wsj.com',
  'npr.org',
  'pbs.org',
  'cnn.com',
  'nbcnews.com',
  'cbsnews.com',
  'abcnews.com',
  'abcnews.go.com',
  'politico.com',
  'politico.eu',
  'axios.com',
  // by region
  'kyivindependent.com',
  'timesofisrael.com',
  'haaretz.com',
  'scmp.com',
  'japantimes.co.jp',
  'nhk.or.jp',
  'straitstimes.com',
  'thehindu.com',
  'abc.net.au',
];

const GOOD = new Set(GOOD_OUTLETS);

// Whether an address is on one of the good outlets: the site itself or a subdomain of it. Not a web address: false.
export function isGoodOutlet(url: string | null | undefined): boolean {
  if (!url) return false;
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return false;
  }
  // www.bbc.com → www.bbc.com, bbc.com, com: the site is good when any of these is on the list.
  const parts = host.split('.');
  return parts.some((_, i) => GOOD.has(parts.slice(i).join('.')));
}
