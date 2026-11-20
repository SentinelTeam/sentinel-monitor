// What the research agents can do: each tool in plain words, what it returns and its limits, and on request the code that runs it.
import Link from 'next/link';
import { requireRole } from '../lib/session';
import { toolSource } from '../lib/toolSource';
import { reportLinks } from '../lib/urls';
import { Header } from '../reader/Header';

const TOOLS = [
  {
    id: 'search_items',
    variable: 'searchItems',
    what: 'Searches the news, posts and comments our own system already collected and analysed, by meaning and by words, for the days the run covers.',
    returns: 'Up to 10 items, best match first. Each has a summary a model wrote earlier, the source and the date.',
    use: 'The first stop for almost every question: what we already know about it, and who reported it.',
  },
  {
    id: 'web_search',
    variable: 'webSearchTool',
    what: 'A live web search (Brave), for what our own items do not have.',
    returns:
      'Up to 6 results with a title, the address and a short description. Not the whole page: a claim made from a web result rests on that description only.',
    use: 'To find the original source of something, or what happened after we last collected.',
  },
  {
    id: 'search_discussions',
    variable: 'searchDiscussions',
    what: 'Searches what people wrote in Reddit posts and comments, tweets and the opening posts of 4chan threads, by the words in them.',
    returns: 'Up to 10 posts, as they were written.',
    use: 'To see what people say or think about something, and to find leads the news does not have. The first search after a quiet hour can take up to 30 seconds.',
  },
  {
    id: 'read_thread',
    variable: 'readThreadTool',
    what: 'Opens one discussion that a search found, to read the replies around a post.',
    returns:
      'The post and up to 30 of its best scored replies (or the replies to a tweet, or the posts of a 4chan thread).',
    use: 'When one post looks important and the search gave only its first lines.',
  },
  {
    id: 'read_item',
    variable: 'readItemTool',
    what: 'Reads the text of one of our items that a search already found: the article page (when we fetched it), the post, the comment or the tweet, not the short summary.',
    returns: 'The item’s title and its own text, up to 6,000 characters. It works only on items the run already has.',
    use: 'To check what a source really says before reporting it, above all numbers, names, attributions and quotes.',
  },
] as const;

export async function ResearchToolsPage() {
  await requireRole('analyst');
  return (
    <>
      <Header place={{ section: 'research' }} reportLinks={reportLinks({})} />
      <div className="head">
        <div className="head-title">
          <h1>Research tools</h1>
          <Link href="/research" className="accent">
            ← back to research
          </Link>
        </div>
      </div>
      <div className="page st-main">
        <section className="st-tools-page">
          <p>
            A research run has a main model that plans and writes the report, and searchers it sends out. A searcher can
            call these four tools. Each searcher makes at most 5 tool calls per search, and the main model starts at
            most 5 searches in a round.
          </p>
          {TOOLS.map((t) => {
            const src = toolSource(t.variable);
            return (
              <article key={t.id} className="st-tool-card">
                <h2 className="mono">{t.id}</h2>
                <dl>
                  <dt>What it does</dt>
                  <dd>{t.what}</dd>
                  <dt>What it returns</dt>
                  <dd>{t.returns}</dd>
                  <dt>When it is used</dt>
                  <dd>{t.use}</dd>
                </dl>
                <details className="st-more st-tool-code">
                  <summary>Show the code</summary>
                  {src ? (
                    <pre>
                      <code>{src.code}</code>
                    </pre>
                  ) : (
                    <p className="muted st-hint">The code could not be read here.</p>
                  )}
                </details>
              </article>
            );
          })}
        </section>
      </div>
    </>
  );
}
