import type { Metadata } from 'next';
import { MapPage } from '../../map/MapPage';
import { parseView } from '../../map/params';

export const metadata: Metadata = { title: 'Map' };

export default async function Map({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  return <MapPage view={parseView(await searchParams)} />;
}
