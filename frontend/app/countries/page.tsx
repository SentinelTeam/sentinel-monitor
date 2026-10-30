import type { Metadata } from 'next';
import { CountriesPage } from '../../countries/CountriesPage';
import { parseView } from '../../countries/params';

export const metadata: Metadata = { title: 'Countries' };

export default async function Countries({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  return <CountriesPage view={parseView(await searchParams)} />;
}
