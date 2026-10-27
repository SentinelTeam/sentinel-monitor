import type { Metadata } from 'next';
import { ChanNewPage } from '../../../possibly-new/ChanNewPage';
import { parseChanView } from '../../../possibly-new/chanParams';

export const metadata: Metadata = { title: 'Possibly new on 4chan' };

export default async function PossiblyNewChan({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  return <ChanNewPage view={parseChanView(await searchParams)} />;
}
