import type { Metadata } from 'next';
import { PossiblyNewPage } from '../../possibly-new/PossiblyNewPage';
import { parseView } from '../../possibly-new/params';

export const metadata: Metadata = { title: 'Possibly new' };

export default async function PossiblyNew({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  return <PossiblyNewPage view={parseView(await searchParams)} />;
}
