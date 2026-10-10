import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { WeeklyDigestPage } from '../../../../reader/WeeklyDigestPage';

export const metadata: Metadata = { title: 'Weekly digest' };

// The week whose last daily report is `date`.
export default async function WeeklyDigestOfDate({ params }: { params: Promise<{ date: string }> }) {
  const { date } = await params;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) notFound();
  return <WeeklyDigestPage date={date} />;
}
