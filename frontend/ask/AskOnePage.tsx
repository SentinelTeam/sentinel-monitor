// One ask, at its own address (/research/tweets/14): how far it is, then the answer and the tweets behind it. The address can be sent to someone.
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { connection } from 'next/server';
import { getTwitterAsk } from '../lib/api';
import { requireRole } from '../lib/session';
import { reportLinks } from '../lib/urls';
import { Header } from '../reader/Header';
import { AskDetail } from './AskDetail';

export async function AskOnePage({ id }: { id: number }) {
  await connection();
  await requireRole('analyst');
  const ask = await getTwitterAsk(id);
  if (!ask) notFound();
  return (
    <>
      <Header place={{ section: 'research' }} reportLinks={reportLinks({})} />
      <div className="head">
        <div className="head-title">
          <h1>Tweet list</h1>
          <span className="period">#{ask.id}</span>
          <Link href="/research?mode=tweets" className="accent">
            ← all asks
          </Link>
        </div>
      </div>
      <div className="page st-main">
        <AskDetail initial={ask} />
      </div>
    </>
  );
}
