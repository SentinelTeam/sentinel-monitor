import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { AskOnePage } from '../../../../ask/AskOnePage';

export const metadata: Metadata = { title: 'Tweet list' };

export default async function AskById({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^\d{1,9}$/.test(id)) notFound();
  return <AskOnePage id={Number(id)} />;
}
