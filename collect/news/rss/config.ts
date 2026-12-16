// Every RSS/Atom feed the rss collector reads.
// Merged from usul (fetch/src/*/config.ts) and eye-of-sauron (server/sources/*).
// The 18 Google Alerts are in google-alerts.ts. Sources that are not feeds (GDELT, later Hacker News, ...) have their own folders.
// Removed after probing on 2026-10-03: CNN (all six feeds dead, newest item 2+ years old)
// and The Batch (feed URL returns 404).

import type { Feed } from './feed';
import { GOOGLE_ALERTS } from './google-alerts';

const BROWSER_UA = {
  'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36',
};

export const FEEDS: Feed[] = [
  ...GOOGLE_ALERTS,

  // ── AI labs ───────────────────────────────────────────────────────────
  { name: 'OpenAI', url: 'https://openai.com/news/rss.xml', origin: 'rss:openai', tags: ['ai', 'lab'] },
  {
    name: 'OpenAI system cards',
    url: 'https://deploymentsafety.openai.com/rss.xml',
    origin: 'rss:openai-system-cards',
    tags: ['ai', 'lab', 'system-card'],
  },
  // Anthropic has no feed (rsshub's copy answers 403 since 2026-10-03): it has its own collector, collect/news/anthropic.
  { name: 'Google DeepMind', url: 'https://deepmind.google/blog/rss.xml', origin: 'rss:deepmind', tags: ['ai', 'lab'] },

  // ── AI evaluators ─────────────────────────────────────────────────────
  { name: 'METR', url: 'https://metr.org/feed.xml', origin: 'rss:metr', tags: ['ai', 'research'] },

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

  // ── Cyber, disasters, UN ── (added 2026-10-13, from the eye-of-sauron roadmap; probed first)
  {
    name: 'CISA advisories',
    url: 'https://www.cisa.gov/cybersecurity-advisories/all.xml',
    origin: 'rss:cisa',
    tags: ['cyber', 'us-gov'],
  },
  {
    name: 'Check Point Research',
    url: 'https://research.checkpoint.com/feed/',
    origin: 'rss:checkpoint-research',
    tags: ['cyber'],
  },
  {
    name: 'AWS Security',
    url: 'https://aws.amazon.com/blogs/security/feed/',
    origin: 'rss:aws-security',
    tags: ['cyber'],
  },
  {
    name: 'huntback',
    url: 'https://huntback.io/blog/feed.xml',
    origin: 'rss:huntback',
    tags: ['cyber'],
  },
  {
    name: 'Beazley Security Labs',
    url: 'https://labs.beazley.security/articles/atom.xml',
    origin: 'rss:beazley-security-labs',
    tags: ['cyber'],
  },
  {
    name: 'Acronis Threat Research Unit',
    url: 'https://www.acronis.com/en-us/tru/feed.xml',
    origin: 'rss:acronis-tru',
    tags: ['cyber'],
  },
  {
    name: 'Zscaler ThreatLabz',
    url: 'https://www.zscaler.com/blogs/feeds/security-research',
    origin: 'rss:zscaler-threatlabz',
    tags: ['cyber'],
  },
  {
    name: 'MalBear Labs',
    url: 'https://malbearlabs.com/feed.xml',
    origin: 'rss:malbear-labs',
    tags: ['cyber'],
  },
  {
    name: 'BBC cyber attacks',
    url: 'https://www.bbc.com/news/topics/cp3mvpdp1r2t/rss.xml',
    origin: 'rss:bbc-cyber',
    tags: ['news', 'cyber'],
  },
  {
    name: 'Disaster Philanthropy',
    url: 'https://disasterphilanthropy.org/feed/',
    origin: 'rss:disaster-philanthropy',
    tags: ['disasters'],
  },
  {
    name: 'UN News',
    url: 'https://news.un.org/feed/subscribe/en/news/all/rss.xml',
    origin: 'rss:un-news',
    tags: ['news', 'geopolitics'],
  },

  // ── China ── (added 2026-10-14; probed first. SCMP is Hong Kong-based, ECNS is the state-run China News Service, kept as
  // a signal of what the state publishes, like RT. The Chinese-language feeds are stored untranslated, as the Hindi and Russian ones.)
  // Dead or unusable on 2026-10-14: Xinhua's RSS (newest item 3,447 days old), China Daily and The Paper (404), the Ministry of
  // National Defense (TLS certificate error), Global Times (titles only, newest item 4 days old).
  { name: 'SCMP China', url: 'https://www.scmp.com/rss/91/feed', origin: 'rss:scmp-china', tags: ['news', 'china'] },
  // ECNS writes its dates as a bare Beijing time ('2026-10-14 22:06:06', no time zone): read as UTC, every item was 8 hours late and
  // the recent ones looked like they were in the future (found 2026-10-15; 21% of its rows had the fetch time as their date).
  {
    name: 'ECNS (China News Service)',
    url: 'https://www.ecns.cn/rss/rss.xml',
    origin: 'rss:ecns',
    tags: ['news', 'china', 'state-media'],
    utcOffset: '+08:00',
  },
  {
    name: 'BBC Chinese',
    url: 'https://feeds.bbci.co.uk/zhongwen/simp/rss.xml',
    origin: 'rss:bbc-chinese',
    tags: ['news', 'china'],
    lang: 'zh',
  },
  {
    name: 'RFI Chinese',
    url: 'https://www.rfi.fr/cn/rss',
    origin: 'rss:rfi-chinese',
    tags: ['news', 'china'],
    lang: 'zh',
  },
  // CGTN and Chinese technology press
  // Added: 2026-12-16
  {
    name: 'CGTN China',
    url: 'https://www.cgtn.com/subscribe/rss/section/china.xml',
    origin: 'rss:cgtn-china',
    tags: ['news', 'china', 'state-media'],
  },
  {
    name: 'CGTN Business',
    url: 'https://www.cgtn.com/subscribe/rss/section/business.xml',
    origin: 'rss:cgtn-business',
    tags: ['news', 'china', 'economy', 'state-media'],
  },
  {
    name: 'CGTN Technology',
    url: 'https://www.cgtn.com/subscribe/rss/section/tech-sci.xml',
    origin: 'rss:cgtn-tech',
    tags: ['news', 'china', 'tech', 'science', 'state-media'],
  },
  {
    name: 'iFanr',
    url: 'https://www.ifanr.com/feed',
    origin: 'rss:ifanr',
    tags: ['news', 'china', 'tech'],
    lang: 'zh',
  },

  // ── Taiwan ──
  {
    name: 'CNA Cross-Strait',
    url: 'https://feeds.feedburner.com/rsscna/mainland',
    origin: 'rss:cna-mainland',
    tags: ['news', 'taiwan', 'china'],
    lang: 'zh',
  },
  {
    name: 'Liberty Times Defense',
    url: 'https://news.ltn.com.tw/rss/def.xml',
    origin: 'rss:ltn-defense',
    tags: ['news', 'taiwan', 'military'],
    lang: 'zh',
  },

  // ── Ukraine ──
  {
    name: 'The Kyiv Independent',
    url: 'https://kyivindependent.com/news-archive/rss/',
    origin: 'rss:kyiv-independent',
    tags: ['news', 'ukraine'],
  },
  {
    name: 'Ukrainska Pravda',
    url: 'https://www.pravda.com.ua/eng/rss/view_news/',
    origin: 'rss:ukrainska-pravda',
    tags: ['news', 'ukraine'],
  },

  // ── Tech and AI press ─────────────────────────────────────────────────
  {
    name: 'TechCrunch AI',
    url: 'https://techcrunch.com/category/artificial-intelligence/feed/',
    origin: 'rss:techcrunch-ai',
    tags: ['tech', 'ai'],
  },
  {
    name: 'The Verge AI',
    url: 'https://www.theverge.com/rss/ai-artificial-intelligence/index.xml',
    origin: 'rss:theverge-ai',
    tags: ['tech', 'ai'],
  },
  {
    name: 'Ars Technica',
    url: 'https://feeds.arstechnica.com/arstechnica/technology-lab',
    origin: 'rss:arstechnica',
    tags: ['tech'],
  },
  {
    name: 'MIT Technology Review',
    url: 'https://www.technologyreview.com/feed/',
    origin: 'rss:mit-tech-review',
    tags: ['tech', 'ai'],
  },
  {
    name: 'Wired AI',
    url: 'https://www.wired.com/feed/tag/ai/latest/rss',
    origin: 'rss:wired-ai',
    tags: ['tech', 'ai'],
  },
  {
    name: 'Google AI Blog',
    url: 'https://blog.google/technology/ai/rss/',
    origin: 'rss:google-ai',
    tags: ['ai', 'research'],
  },
  {
    name: 'Microsoft Research',
    url: 'https://www.microsoft.com/en-us/research/feed/',
    origin: 'rss:microsoft-research',
    tags: ['ai', 'research'],
  },
  {
    name: 'Simon Willison',
    url: 'https://simonwillison.net/atom/everything/',
    origin: 'rss:simonwillison',
    tags: ['ai', 'blog'],
  },
  {
    name: 'Rogue AI Tracker',
    url: 'https://rogueaitracker.com/feed.xml',
    origin: 'rss:rogue-ai-tracker',
    tags: ['ai'],
  },
  {
    name: 'AI Misalignment Watch',
    url: 'https://misalignmentwatch.com/feed-incidents.xml',
    origin: 'rss:misalignment-watch',
    tags: ['ai'],
  },

  // ── India ── (provenance unreviewed except Times of India: low propaganda risk)
  {
    name: 'Indian Express',
    url: 'https://indianexpress.com/section/india/feed/',
    origin: 'rss:indian-express',
    tags: ['news', 'india'],
  },
  {
    name: 'NDTV',
    url: 'https://feeds.feedburner.com/ndtvnews-top-stories',
    origin: 'rss:ndtv',
    tags: ['news', 'india'],
  },
  {
    name: 'Times of India',
    url: 'https://timesofindia.indiatimes.com/rssfeeds/-2128936835.cms',
    origin: 'rss:times-of-india',
    tags: ['news', 'india'],
  },
  {
    name: 'NDTV India',
    url: 'https://feeds.feedburner.com/ndtvkhabar-latest',
    origin: 'rss:ndtv-india',
    tags: ['news', 'india'],
    lang: 'hi',
  },
  {
    name: 'Amar Ujala',
    url: 'https://www.amarujala.com/rss/national.xml',
    origin: 'rss:amar-ujala',
    tags: ['news', 'india'],
    lang: 'hi',
  },
  {
    name: 'Aaj Tak',
    url: 'https://www.aajtak.in/rssfeeds/?id=home',
    origin: 'rss:aaj-tak',
    tags: ['news', 'india'],
    lang: 'hi',
  },
  {
    name: 'BBC Hindi',
    url: 'https://feeds.bbci.co.uk/hindi/rss.xml',
    origin: 'rss:bbc-hindi',
    tags: ['news', 'india'],
    lang: 'hi',
  },

  // ── Russia ── (mixed provenance on purpose; RT is state media, kept as a signal of what the state publishes)
  { name: 'RT', url: 'https://www.rt.com/rss/', origin: 'rss:rt', tags: ['news', 'russia', 'state-media'] },
  {
    name: 'Interfax RU',
    url: 'https://www.interfax.ru/rss.asp',
    origin: 'rss:interfax-ru',
    tags: ['news', 'russia'],
    lang: 'ru',
  },
  {
    name: 'Novaya Gazeta Europe',
    url: 'https://novayagazeta.eu/feed/rss',
    origin: 'rss:novaya-gazeta-europe',
    tags: ['news', 'russia'],
    lang: 'ru',
  },
  {
    name: 'BBC Russian',
    url: 'https://feeds.bbci.co.uk/russian/rss.xml',
    origin: 'rss:bbc-russian',
    tags: ['news', 'russia'],
    lang: 'ru',
  },
  {
    name: 'RT Russia',
    url: 'https://www.rt.com/rss/russia/',
    origin: 'rss:rt-russia',
    tags: ['news', 'russia', 'state-media'],
  },
  {
    name: 'Moscow Times',
    url: 'https://www.themoscowtimes.com/rss/news',
    origin: 'rss:moscow-times',
    tags: ['news', 'russia'],
  },
];
