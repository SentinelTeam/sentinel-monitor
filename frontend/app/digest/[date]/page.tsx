import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { DigestPage } from '../../../reader/DigestPage';

export const metadata: Metadata = { title: 'Digest' };

export default async function DigestOfDate({ params }: { params: Promise<{ date: string }> }) {
  const { date } = await params;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) notFound();
  return <DigestPage date={date} />;
}
