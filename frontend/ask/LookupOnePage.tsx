// One lookup, at its own address (/ask/lookup/14): how it goes, then the answer and the items behind it. The address can be sent to someone.
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { connection } from 'next/server';
import { getLookup } from '../lib/api';
import { requireRole } from '../lib/session';
import { reportLinks } from '../lib/urls';
import { Header } from '../reader/Header';
import { LookupDetail } from './LookupDetail';

export async function LookupOnePage({ id }: { id: number }) {
  await connection();
  await requireRole('analyst');
  const lookup = await getLookup(id);
  if (!lookup) notFound();
  return (
    <>
      <Header place={{ section: 'ask' }} reportLinks={reportLinks({})} />
      <div className="head">
        <div className="head-title">
          <h1>Event lookup</h1>
          <span className="period">#{lookup.id}</span>
          <Link href="/ask" className="accent">
            ← all asks
          </Link>
        </div>
      </div>
      <div className="page st-main">
        <LookupDetail initial={lookup} />
      </div>
    </>
  );
}
