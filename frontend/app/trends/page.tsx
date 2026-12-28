import type { Metadata } from 'next';
import { TrendsPage } from '../../trends/TrendsPage';
import { parseView } from '../../trends/params';

export const metadata: Metadata = { title: 'Trends' };

export default async function Trends({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  return <TrendsPage view={parseView(await searchParams)} />;
}
