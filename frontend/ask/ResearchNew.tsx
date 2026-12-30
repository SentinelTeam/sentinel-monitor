'use client';
// Where a question is asked (/research): the same two sides as the workspace of a run, so asking and reading feel like one place. On the left the
// research made before (and how it works), on the right the conversation, which begins with the question: it is written in the box, and pressing Ask
// makes the run and opens it. The old page, a form above the list, is one switch away ("Classic layout").
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import type { ResearchSummary } from '../../api/schemas';
import { researchApi } from '../lib/browserApi';
import { ChangeNotice, useChanges } from '../lib/changes';
import { usePanes } from './panes';
import { ResearchHome, RunList } from './ResearchHome';
import { DAYS } from './research';

type Tab = 'past' | 'how';
// Questions to start from: they fill the box, to be changed.
const EXAMPLES = [
  'How did the METR report on Anthropic spread, who pushed it, and what does the original say?',
  'What is known about a reported [attack or outage], who is blamed, and on what evidence? Include what is disputed.',
];

export function ResearchNew({ runs }: { runs: ResearchSummary[] }) {
  const router = useRouter();
  const changes = useChanges();
  const panes = usePanes();
  const { mode, changeMode } = panes;
  const [classic, setClassic] = useState(false);
  const [tab, setTab] = useState<Tab>('past');
  const [question, setQuestion] = useState('');
  const [days, setDays] = useState(7);
  const [document, setDocument] = useState<string | null>(null); // the person's own text to start from; null: the box is closed
  const [asked, setAsked] = useState<string | null>(null); // the question being sent: shown as said, while the run is made
  useEffect(() => {
    try {
      if (
        new URLSearchParams(window.location.search).get('classic') === '1' ||
        window.localStorage.getItem('research.classic') === '1'
      )
        // eslint-disable-next-line react-hooks/set-state-in-effect -- reads the browser's storage after the first render on purpose: the server cannot know it, and reading it while rendering would not match what the server sent
        setClassic(true);
    } catch {
      /* the defaults do */
    }
  }, []);
  function pickClassic(on: boolean) {
    setClassic(on);
    try {
      window.localStorage.setItem('research.classic', on ? '1' : '0');
    } catch {
      /* not kept */
    }
  }

  async function ask() {
    const q = question.trim();
    if (q.length < 10 || asked) return;
    setAsked(q);
    // Every research is steered: the agent stops after each round and waits.
    const made = await changes.run(() => researchApi.start(q, days, 'supervised', document?.trim() || undefined));
    if (!made) return setAsked(null); // the notice says why; what was written stays in the box
    router.push(`/research/${made.id}`);
  }

  // The way back from the classic page: shown only there (it is reached with ?classic=1).
  const back = (
    <button type="button" className="link st-ws-classic st-ws-classic-home" onClick={() => pickClassic(false)}>
      Back to the new layout
    </button>
  );
  if (classic)
    return (
      <>
        {back}
        <ResearchHome runs={runs} />
      </>
    );

  return (
    <section className="st-wide">
      <ChangeNotice changes={changes} />
      <div {...panes.rootProps}>
        <div className="st-ws-lens">
          <div className="st-ws-seg" role="tablist" aria-label="Research">
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'past'}
              className={tab === 'past' ? 'on' : undefined}
              onClick={() => setTab('past')}
            >
              Past research · {runs.length}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'how'}
              className={tab === 'how' ? 'on' : undefined}
              onClick={() => setTab('how')}
            >
              How it works
            </button>
            <Link href="/research/tools" className="st-ws-seg-link">
              Tools ↗
            </Link>
            <button
              type="button"
              className="st-ws-fit"
              title={mode === 'views' ? 'Show the conversation again' : 'Give this side the whole width'}
              onClick={() => changeMode(mode === 'views' ? 'split' : 'views')}
            >
              {mode === 'views' ? 'Show conversation' : 'Expand'}
            </button>
          </div>
          <div role="tabpanel" className="st-ws-panel st-ws-white" hidden={tab !== 'past'}>
            {runs.length === 0 ? (
              <p className="muted st-hint">Nothing has been researched yet. Ask the first question on the right.</p>
            ) : (
              <RunList runs={runs} compact />
            )}
          </div>
          <div role="tabpanel" className="st-ws-panel st-ws-white" hidden={tab !== 'how'}>
            <HowItWorks />
          </div>
        </div>

        {panes.handle}

        <section className="st-ws-chat" aria-label="Conversation">
          <div className="st-ws-chat-head">
            <span className="st-sub">Conversation</span>
            <button
              type="button"
              className="st-ws-fit"
              title={mode === 'chat' ? 'Show the other side again' : 'Give the conversation the whole width'}
              onClick={() => changeMode(mode === 'chat' ? 'split' : 'chat')}
            >
              {mode === 'chat' ? 'Show past research' : 'Expand'}
            </button>
          </div>
          <div className="st-ws-thread">
            <div className="st-msg agent">
              <p>What do you want to find out?</p>
              <p className="muted st-hint">
                Say it in a sentence or two, with the names, places and period that matter. I plan a few searches, look
                through the items we kept, the web and what people wrote, and write a short report where every claim
                names its source. After each round I stop and wait for you: you edit the draft and say what to look into
                next. You can also start from a document of your own.
              </p>
              {!asked && (
                <div className="st-msg-chips">
                  {EXAMPLES.map((e) => (
                    <button key={e} type="button" className="st-chip" onClick={() => setQuestion(e)}>
                      {e.length > 70 ? `${e.slice(0, 68).trimEnd()}…` : e}
                    </button>
                  ))}
                </div>
              )}
            </div>
            {asked && (
              <>
                <div className="st-msg me">
                  <p>{asked}</p>
                </div>
                <div className="st-msg agent st-msg-live">
                  <p className="mono muted">Starting the research…</p>
                </div>
              </>
            )}
          </div>
          <div className="st-ws-composer">
            <label htmlFor="rn-question" className="muted st-hint">
              Your question
            </label>
            <textarea
              id="rn-question"
              rows={3}
              value={question}
              disabled={!!asked}
              maxLength={1000}
              placeholder="For example: what is known about…"
              onChange={(e) => setQuestion(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) void ask();
              }}
            />
            {document !== null && (
              <>
                <label htmlFor="rn-document" className="muted st-hint">
                  Your document. It becomes the draft: the agent checks it, looks for what it is missing, and builds the
                  report on it.
                </label>
                <textarea
                  id="rn-document"
                  rows={8}
                  value={document}
                  disabled={!!asked}
                  maxLength={20000}
                  placeholder="Paste your text here"
                  onChange={(e) => setDocument(e.target.value)}
                />
              </>
            )}
            <div className="st-ws-buttons">
              <select
                value={days}
                disabled={!!asked}
                onChange={(e) => setDays(Number(e.target.value))}
                aria-label="Period"
              >
                {DAYS.map((d) => (
                  <option key={d} value={d}>
                    {d === 1 ? 'Last day' : `Last ${d} days`}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className="link"
                disabled={!!asked}
                onClick={() => setDocument(document === null ? '' : null)}
              >
                {document === null ? 'Start from a document' : 'Remove the document'}
              </button>
              <span className="st-ws-spacer" />
              <button
                type="button"
                className="st-btn dark"
                disabled={!!asked || question.trim().length < 10}
                onClick={() => void ask()}
              >
                {asked ? 'Starting…' : 'Ask'}
              </button>
            </div>
          </div>
        </section>
      </div>
    </section>
  );
}

// What each part of a run is for, as the run page explains it to someone who has not seen it.
function HowItWorks() {
  return (
    <div className="st-explain">
      <dl>
        <dt>The conversation</dt>
        <dd>
          Your question, then for each round what the agent set out to do, what it found and what it could not check.
          You can tell it what to look into next.
        </dd>
        <dt>Draft</dt>
        <dd>
          The document of the research. It starts as your own text, if you pasted one, or as what the agents have
          established so far. You edit it between rounds; the agent reads your draft and builds the report on it.
        </dd>
        <dt>Leads</dt>
        <dd>
          Things the agents saw but could not check. <b>Follow</b> sends the next round after it, and <b>Drop</b>{' '}
          forgets it. A lead you leave alone is followed. <b>Check it now</b> runs one search for that lead without
          starting the round.
        </dd>
        <dt>Evidence</dt>
        <dd>
          Everything the main model was shown. <i>Our items</i> went through our own review; <i>the web</i> are pages
          found by a search; <i>discussions</i> are posts and comments people wrote, claims and not facts.
        </dd>
        <dt>Search</dt>
        <dd>
          Look through our items and the discussions yourself, and add what you find to the evidence or to a lead.
        </dd>
        <dt>Search flow</dt>
        <dd>Every step so far: the main model, each search it asked for and why, and each tool call.</dd>
      </dl>
    </div>
  );
}
