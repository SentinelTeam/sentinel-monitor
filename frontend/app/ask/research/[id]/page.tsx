import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { ResearchOnePage } from '../../../../ask/ResearchOnePage';

export const metadata: Metadata = { title: 'Research' };

export default async function ResearchById({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^\d{1,9}$/.test(id)) notFound();
  return <ResearchOnePage id={Number(id)} />;
}
