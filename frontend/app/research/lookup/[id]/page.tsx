import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { LookupOnePage } from '../../../../ask/LookupOnePage';

export const metadata: Metadata = { title: 'Quick lookup' };

export default async function LookupById({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^\d{1,9}$/.test(id)) notFound();
  return <LookupOnePage id={Number(id)} />;
}
