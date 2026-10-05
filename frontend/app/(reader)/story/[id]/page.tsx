import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { readStoryFrom } from '../../../../lib/urls';
import { StoryPage } from '../../../../reader/StoryPage';

export const metadata: Metadata = { title: 'Story' };

export default async function Story({ params, searchParams }: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const id = Number((await params).id);
  if (!Number.isSafeInteger(id) || id <= 0) notFound();
  return <StoryPage id={id} from={readStoryFrom(await searchParams)} />;
}
