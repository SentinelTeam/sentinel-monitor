# Sources: usul, eye-of-sauron and sentinel-monitor

**As of 2026-10-06.** Every source the two older tools pull or planned to pull, and whether sentinel-monitor has it. **Update the Status column as sources are added**, with the date.

How it was checked: by reading the code of all three tools (usul's `fetch/src/`, eye-of-sauron's `server/sources/`), their roadmaps (usul's `ROADMAP.md`, eye-of-sauron's `guides/ROADMAP.md`), and our database (read-only). Usul's collectors ran as systemd services, one per folder (each has a `.service` file); its Docker setup was added recently and is not a guide to what runs. News sources are compared in more detail in [news-parity.md](news-parity.md).

**Status:**
`done` sentinel-monitor collects it ·
`check` we have it, with something to verify ·
`todo` an old tool collects it and we don't: a parity gap ·
`planned` only on a roadmap, nobody collects it: decide whether we want it ·
`skip` not worth adding

## Social

| Source | usul | eye-of-sauron | sentinel-monitor | Status |
|---|---|---|---|---|
| Reddit | Reads the reddit tool's API, not Reddit itself: AI-focused posts every 2 h, and the country "collection" feed every 5 min (comments only from r/China, r/China_irl, r/india, r/brasil) | Roadmap: AI psychosis, financial panic, "100K subreddits, parse for alarmingness" | Own collector: 1,130 active subreddits, posts and comments ([reddit-collector.md](reddit-collector.md)) | `done` |
| Twitter / X | Reads the old Go worker's table (`tweets0x001`) every 15 min, list names as topics | WIP: a tweets client; a weekly digest of @xAI and @elonmusk | Own collector: 2,803 accounts, including @xAI, @elonmusk, @RapidResponse47, @NWSSWPC ([twitter-collector.html](twitter-collector.html)) | `done` |
| 4chan | Reads dredge4us's `/raw-posts` feed every 5 min, all boards it polls, last 5 days | Roadmap: AI developments, AI experimentation | `collect/chan`: reads 4chan itself, not dredge4us. Built 2026-10-15 (g, biz, his, k, int, news, sci): the live tier follows threads while alive, the archive pass reads each archived thread once more, forward only; the monitoring and the analysis are not built | `check` |
| Red Note (Chinese social media) | – | Roadmap | – | `planned` |

## News: what the old tools collect

| Source | usul | eye-of-sauron | sentinel-monitor | Status |
|---|---|---|---|---|
| Google Alerts | 18 feeds | 16 feeds | All 18 feeds | `done` |
| RSS feeds: tech/AI, India, Russia | 22 feeds | – | 21 of them, plus more (43 feeds in all) | `check`: The Batch (deeplearning.ai) returns 404 |
| OpenAI, Google DeepMind | ✓ | ✓ | ✓ | `done` |
| Anthropic | via rsshub.app | via rsshub.app | `collect/news/anthropic`: the site's sitemap, every 3 h; news, research and engineering posts | `done` 2026-10-14 |
| xAI | – | Weekly digest of @xAI and @elonmusk tweets | Both accounts in the Twitter collector | `done` |
| DSCA arms sales | ✓ | ✓, plus a page scraper | ✓ | `check`: newest item is 8 months old, the feed may have moved |
| White House presidential actions | ✓ | ✓ | ✓ | `done` |
| Global Biodefense | ✓ | ✓ | ✓ | `done` |
| Hacker News | Algolia, ≥10 points, hourly | Same API, ≥2 points or comments | `collect/news/hackernews`, ≥10 points, hourly | `done` 2026-10-13 |
| GDELT GKG | Every 15 min, >100 killed or >1,000 wounded | Same | `collect/news/gdelt`, same cut | `done` |
| arXiv (cs.AI/LG/CL/CV, stat.ML) | Newest 50, every 30 min | – | `collect/news/arxiv`: every 30 min, pages back until a paper is already stored | `done` 2026-10-13 |
| Wikipedia current events | Through the to-rss.xyz proxy, every 12 h | Same | `collect/news/wikinews`: the MediaWiki API directly, every 3 h, last 3 days | `done` 2026-10-13 |
| Chinese news feeds: SCMP China, ECNS, BBC Chinese, RFI Chinese | – | – | In the RSS collector, 2026-10-14. Xinhua's RSS is dead, China Daily and The Paper return 404, the Ministry of Defense has a TLS error, Global Times gives titles only | `done` 2026-10-14. Stored untranslated (`lang` zh for the last two): stage 1's handling of Chinese is untested |
| GMW Chinese military news (mil.gmw.cn) | Scraper, every 12 h | Scraper + translation | `collect/news/gmw`: the front page every 6 h, the text service fetches the articles; stored in Chinese, untranslated | `done` 2026-10-14 |
| LessWrong, EA Forum (and the Alignment Forum, which is a view of LessWrong) | – | – | `collect/forums`: GraphQL, posts and comments, every 30 min; comments in `forum_comments` (migration `0025`) | `built` 2026-11-18, run on a scratch database only, not deployed; the analysis does not read the comments yet |
| CNN | – | Disabled | – | `skip`: all six feeds dead (checked 2026-10-03) |

## Planned in eye-of-sauron's roadmap, never built

Nobody collects these; each is a decision, not a gap. Grouped as in the roadmap.

| Source | Topic | Status |
|---|---|---|
| More Chinese military sites (GMW is "1 of maybe 4–5"; the others are not named anywhere) | Geopolitics | `planned` |
| [WHO IRIS publications](https://iris.who.int/handle/10665/1642/browse?type=dateissued&order=DESC), [WHO publications](https://www.who.int/publications/i) | Bio | `planned` |
| [CDC bird flu spotlights](https://www.cdc.gov/bird-flu/spotlights/) | Bio | `planned` |
| [Disaster Philanthropy weekly update](https://disasterphilanthropy.org/blog/) | Disasters | `done` 2026-10-13: in the RSS collector. *Review note, delete once reviewed:* **title only**: the site answers the server with HTTP 403 (all 10 pages on the first day), so the text service can't fill the body, which stays "The post X appeared first on…". Accepted: one weekly feed |
| [NOAA space weather (SWPC)](https://www.swpc.noaa.gov/) | Disasters | `done` 2026-10-14: `collect/news/swpc`, from its JSON alerts (it has no RSS). Its X account @NWSSWPC is also collected and posts the same alerts |
| [UN News](https://news.un.org/en/news) | Geopolitics | `done` 2026-10-13: in the RSS collector |
| [Check Point threat intelligence reports](https://research.checkpoint.com/) | Cyber | `done` 2026-10-13: in the RSS collector |
| [CISA cybersecurity advisories](https://www.cisa.gov/news-events/cybersecurity-advisories) | Cyber | `done` 2026-10-13: in the RSS collector |
| [BBC cyber attacks topic](https://www.bbc.com/news/topics/cp3mvpdp1r2t) | Cyber | `done` 2026-10-13: in the RSS collector |
| [board-cybersecurity alerts](https://www.board-cybersecurity.com/alerts/) | Cyber | `planned` |
| [Taiwan Ministry of National Defense news](https://www.mnd.gov.tw/English/PublishTable.aspx?types=Defense%20News&title=News%20Channel&SelectStyle=Defense%20News), and its X account @mna_roc (not collected) | Geopolitics | `planned` |
| [GlobalSecurity.org](https://www.globalsecurity.org), including its copies of US military press releases | Geopolitics | `planned` |
| [Free Republic](https://freerepublic.com) ("for more right-wing stuff") | Geopolitics | `planned` |
| Jihad Watch (no link in the roadmap) | Geopolitics | `planned` |
| [Defense One: The D Brief](https://www.defenseone.com/topic/The-d-brief/) | Defense | `planned` |
| [RealClearWorld](https://www.realclearworld.com/) | Geopolitics | `planned` |
| [AI safety feed helpers](https://github.com/MattB543/ai-safety-feed-helpers) (a list of AI-safety feeds) | AI | `planned` |
| Wire services: Reuters, AP, AFP (also "prefer the wire original when the same story appears twice") | News | `planned` |
| News search APIs: [NewsCatcher](https://www.newscatcherapi.com/), News API, [Exa](https://exa.ai/) | News | `planned` |
| [neuters.de](https://neuters.de/) (a Reuters front end showing recent articles) | News | `planned` |
| Forecaster suggestions ("this could be a whole thing") | – | `planned` |

## When adding a source

1. Change its Status to `done (YYYY-MM-DD)` in the tables above; for news, update [news-parity.md](news-parity.md) too.
2. A source we add that neither old tool had goes in a new row with `–` in both their columns.
