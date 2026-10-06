// Every RSS/Atom feed the rss collector reads.
// Merged from usul (fetch/src/*/config.ts) and eye-of-sauron (server/sources/*).
// Non-feed sources (GDELT, Hacker News, arXiv, Wikipedia current events, GMW) get their own collector folders next to rss/.
// Removed after probing on 2026-10-03: CNN (all six feeds dead, newest item 2+ years old)
// and The Batch (feed URL returns 404).

export interface Feed {
  name: string;
  url: string;
  origin: string; // stored in news_articles.origin
  tags: string[]; // stored in news_articles.feed_tags: what the feed publishes, not a routing decision
  lang?: string; // ISO code when the feed is not in English
  headers?: Record<string, string>;
  disabled?: string; // why it is not fetched; the collector skips it
}

const BROWSER_UA = {
  'User-Agent':
    'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36',
};

// ── Google Alerts ───────────────────────────────────────────────────────
// Links come wrapped in a google.com redirect; the real URL is its `url` parameter.
const GALERTS_BASE = 'https://www.google.com/alerts/feeds/12823167512648692611/';
const GALERTS: [keyword: string, id: string][] = [
  ['War', '14775069330880237129'],
  ['Emergency', '10752650238419774131'],
  ['disaster', '1731039193900529474'],
  ['alert', '1731039193900529512'],
  ['nuclear', '16302398974188618783'],
  ['human-to-human', '16363046595406729950'],
  ['pandemic', '1689941676777225519'],
  ['blockade', '8592384102868889996'],
  ['invasion', '14400132195257773260'],
  ['undersea cables', '16660286502183277886'],
  ['Carrington event', '17032681478781817561'],
  ['mystery pneumonia', '17032681478781820157'],
  ['China Taiwan', '3055804732710246461'],
  ['Russia Ukraine', '16094280695893389744'],
  ['OpenAI announces AGI', '500375972710348852'],
  ['military exercise', '267614087142809738'],
  ['Kessler syndrome', '14873084661553437561'],
  ['Cyberattack', '4267352864131660551'],
];

export const FEEDS: Feed[] = [
  ...GALERTS.map(([keyword, id]) => ({
    name: `Google Alerts: ${keyword}`,
    url: GALERTS_BASE + id,
    origin: 'galerts',
    tags: ['galerts', keyword.toLowerCase()],
  })),

  // ── AI labs ───────────────────────────────────────────────────────────
  { name: 'OpenAI', url: 'https://openai.com/news/rss.xml', origin: 'rss:openai', tags: ['ai', 'lab'] },
  {
    name: 'Anthropic',
    url: 'https://rsshub.app/anthropic/news',
    origin: 'rss:anthropic',
    tags: ['ai', 'lab'],
    disabled: 'rsshub.app returns HTTP 403 (2026-10-03). Anthropic has no official feed: needs a scraper of anthropic.com/news.',
  },
  { name: 'Google DeepMind', url: 'https://deepmind.google/blog/rss.xml', origin: 'rss:deepmind', tags: ['ai', 'lab'] },

  // ── US government ─────────────────────────────────────────────────────
  // DSCA: responds, but its newest item was 8 months old on 2026-10-03. Quiet, or the feed moved? Check.
  {
    name: 'DSCA major arms sales',
    url: 'https://www.dsca.mil/DesktopModules/ArticleCS/RSS.ashx?ContentType=700&Site=1509&isdashboardselected=0&max=20',
    origin: 'rss:dsca',
    tags: ['defense', 'arms-sales', 'us-gov'],
    headers: BROWSER_UA,
  },
  {
    name: 'White House presidential actions',
    url: 'https://www.whitehouse.gov/presidential-actions/feed/',
    origin: 'rss:whitehouse',
    tags: ['politics', 'us-gov'],
  },

  // ── Biosecurity ───────────────────────────────────────────────────────
  {
    name: 'Global Biodefense',
    url: 'https://globalbiodefense.com/feed/',
    origin: 'rss:globalbiodefense',
    tags: ['biosecurity', 'pandemic'],
  },


  // ── Tech and AI press ─────────────────────────────────────────────────
  { name: 'TechCrunch AI', url: 'https://techcrunch.com/category/artificial-intelligence/feed/', origin: 'rss:techcrunch-ai', tags: ['tech', 'ai'] },
  { name: 'The Verge AI', url: 'https://www.theverge.com/rss/ai-artificial-intelligence/index.xml', origin: 'rss:theverge-ai', tags: ['tech', 'ai'] },
  { name: 'Ars Technica', url: 'https://feeds.arstechnica.com/arstechnica/technology-lab', origin: 'rss:arstechnica', tags: ['tech'] },
  { name: 'MIT Technology Review', url: 'https://www.technologyreview.com/feed/', origin: 'rss:mit-tech-review', tags: ['tech', 'ai'] },
  { name: 'Wired AI', url: 'https://www.wired.com/feed/tag/ai/latest/rss', origin: 'rss:wired-ai', tags: ['tech', 'ai'] },
  { name: 'Google AI Blog', url: 'https://blog.google/technology/ai/rss/', origin: 'rss:google-ai', tags: ['ai', 'research'] },
  { name: 'Microsoft Research', url: 'https://www.microsoft.com/en-us/research/feed/', origin: 'rss:microsoft-research', tags: ['ai', 'research'] },
  { name: 'Simon Willison', url: 'https://simonwillison.net/atom/everything/', origin: 'rss:simonwillison', tags: ['ai', 'blog'] },

  // ── India ── (provenance unreviewed except Times of India: low propaganda risk)
  { name: 'Indian Express', url: 'https://indianexpress.com/section/india/feed/', origin: 'rss:indian-express', tags: ['news', 'india'] },
  { name: 'NDTV', url: 'https://feeds.feedburner.com/ndtvnews-top-stories', origin: 'rss:ndtv', tags: ['news', 'india'] },
  { name: 'Times of India', url: 'https://timesofindia.indiatimes.com/rssfeeds/-2128936835.cms', origin: 'rss:times-of-india', tags: ['news', 'india'] },
  { name: 'NDTV India', url: 'https://feeds.feedburner.com/ndtvkhabar-latest', origin: 'rss:ndtv-india', tags: ['news', 'india'], lang: 'hi' },
  { name: 'Amar Ujala', url: 'https://www.amarujala.com/rss/national.xml', origin: 'rss:amar-ujala', tags: ['news', 'india'], lang: 'hi' },
  { name: 'Aaj Tak', url: 'https://www.aajtak.in/rssfeeds/?id=home', origin: 'rss:aaj-tak', tags: ['news', 'india'], lang: 'hi' },
  { name: 'BBC Hindi', url: 'https://feeds.bbci.co.uk/hindi/rss.xml', origin: 'rss:bbc-hindi', tags: ['news', 'india'], lang: 'hi' },

  // ── Russia ── (mixed provenance on purpose; RT is state media, kept as a signal of what the state publishes)
  { name: 'RT', url: 'https://www.rt.com/rss/', origin: 'rss:rt', tags: ['news', 'russia', 'state-media'] },
  { name: 'Interfax RU', url: 'https://www.interfax.ru/rss.asp', origin: 'rss:interfax-ru', tags: ['news', 'russia'], lang: 'ru' },
  { name: 'Novaya Gazeta Europe', url: 'https://novayagazeta.eu/feed/rss', origin: 'rss:novaya-gazeta-europe', tags: ['news', 'russia'], lang: 'ru' },
  { name: 'BBC Russian', url: 'https://feeds.bbci.co.uk/russian/rss.xml', origin: 'rss:bbc-russian', tags: ['news', 'russia'], lang: 'ru' },
  { name: 'RT Russia', url: 'https://www.rt.com/rss/russia/', origin: 'rss:rt-russia', tags: ['news', 'russia', 'state-media'] },
  { name: 'Moscow Times', url: 'https://www.themoscowtimes.com/rss/news', origin: 'rss:moscow-times', tags: ['news', 'russia'] },
];
