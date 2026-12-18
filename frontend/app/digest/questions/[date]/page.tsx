import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { QuestionsPage } from '../../../../reader/QuestionsPage';

export const metadata: Metadata = { title: 'Forecasting questions' };

// The questions written from the weekly digest whose last day is `date`.
export default async function QuestionsOfWeek({
  params,
  searchParams,
}: {
  params: Promise<{ date: string }>;
  searchParams: Promise<{ review?: string }>;
}) {
  const { date } = await params;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) notFound();
  return <QuestionsPage date={date} review={(await searchParams).review === '1'} />;
}
