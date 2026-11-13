// One research run, at its own address (/ask/research/14): its trace as it goes, then the report and the sources behind it. The address can be sent to someone.
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { connection } from 'next/server';
import { getResearch } from '../lib/api';
import { requireRole } from '../lib/session';
import { reportLinks } from '../lib/urls';
import { Header } from '../reader/Header';
import { ResearchDetail } from './ResearchDetail';

export async function ResearchOnePage({ id }: { id: number }) {
  await connection();
  await requireRole('analyst');
  const run = await getResearch(id);
  if (!run) notFound();
  return (
    <>
      <Header place={{ section: 'ask' }} reportLinks={reportLinks({})} />
      <div className="head">
        <div className="head-title">
          <h1>Research</h1>
          <span className="period">#{run.id}</span>
          <Link href="/ask?mode=research" className="accent">
            ← all asks
          </Link>
        </div>
      </div>
      <div className="page st-main">
        <ResearchDetail initial={run} />
      </div>
    </>
  );
}
