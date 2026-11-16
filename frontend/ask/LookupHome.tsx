'use client';
// The Quick lookup tab (it was called Event lookup): the form, and the lookups made before.
import Link from 'next/link';
import type { LookupSummary } from '../../api/contract';
import * as f from '../lib/format';
import { ChangeNotice, useChanges } from '../lib/changes';
import { LookupForm } from './LookupForm';
import { LOOKUP_STATUS_TEXT } from './lookup';

export function LookupHome({ lookups }: { lookups: LookupSummary[] }) {
  const changes = useChanges();
  return (
    <>
      <ChangeNotice changes={changes} />
      <LookupForm changes={changes} />
      {lookups.length > 0 && (
        <>
          <h3 className="st-sub">Earlier lookups</h3>
          {lookups.map((l) => (
            <Link key={l.id} href={`/research/lookup/${l.id}`} className="st-ask-row st-lookup-row">
              <span className="mono muted">#{l.id}</span>
              <span className="st-ask-q">{l.description}</span>
              <span className="muted">{f.plural(l.found, 'item')}</span>
              <span className={`st-status ${l.status}`}>{LOOKUP_STATUS_TEXT[l.status]}</span>
            </Link>
          ))}
        </>
      )}
    </>
  );
}
