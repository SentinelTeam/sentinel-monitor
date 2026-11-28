import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { DigestPage } from '../../../reader/DigestPage';

export const metadata: Metadata = { title: 'Digest' };

// The digest of one day. `?source=` shows only the items of one source.
export default async function DigestOfDate({
  params,
  searchParams,
}: {
  params: Promise<{ date: string }>;
  searchParams: Promise<{ source?: string | string[] }>;
}) {
  const { date } = await params;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) notFound();
  const { source } = await searchParams;
  return <DigestPage date={date} source={typeof source === 'string' ? source : undefined} />;
}
