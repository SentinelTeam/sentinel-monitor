// Ask: put a question to the tweets of a list. A model judges every tweet of the last days against the filter question, then writes one
// answer from those that passed. The work is done by a worker (analyze/steps/ask.ts); the page makes the ask and reads how it goes.
import { connection } from 'next/server';
import { getTwitterAsks, getTwitterLists } from '../lib/api';
import { requireRole } from '../lib/session';
import { reportLinks } from '../lib/urls';
import { Header } from '../reader/Header';
import { AskHome } from './AskHome';

export async function AskPage() {
  // Render per request: the asks come from the reading API, which does not exist while the image is built.
  await connection();
  await requireRole('analyst');
  const [asks, lists] = await Promise.all([getTwitterAsks(), getTwitterLists()]);
  return (
    <>
      <Header place={{ section: 'ask' }} reportLinks={reportLinks({})} />
      <div className="head">
        <div className="head-title">
          <h1>Ask</h1>
        </div>
      </div>
      <div className="page st-main">
        <AskHome asks={asks} lists={lists} />
      </div>
    </>
  );
}
