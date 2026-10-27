import type { Metadata } from 'next';
import { BrowsePage } from '../../browse/BrowsePage';
import { parseFilters } from '../../browse/browse';

export const metadata: Metadata = { title: 'Browse' };

export default async function Browse({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  return <BrowsePage filters={parseFilters(await searchParams)} />;
}
