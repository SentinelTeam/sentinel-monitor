'use client';
// The Ask page below its header: the form, and the asks made before.
import Link from 'next/link';
import type { TwitterAskSummary } from '../../api/contract';
import * as f from '../lib/format';
import { ChangeNotice, useChanges } from '../lib/changes';
import type { List } from '../settings/twitter';
import { AskForm } from './AskForm';
import { isLive, STATUS_TEXT } from './ask';

export function AskHome({ asks, lists }: { asks: TwitterAskSummary[]; lists: List[] }) {
  const changes = useChanges();
  return (
    <>
      <ChangeNotice changes={changes} />
      <AskForm lists={lists} changes={changes} />
      {asks.length > 0 && (
        <>
          <h3 className="st-sub">Earlier asks</h3>
          {asks.map((a) => (
            <Link key={a.id} href={`/research/tweets/${a.id}`} className="st-ask-row">
              <span className="mono muted">#{a.id}</span>
              <span className="st-ask-q">{a.filterQuestion}</span>
              <span className="muted">{a.list ?? a.usernames.join(', ')}</span>
              <span className={`st-status ${a.status}`}>
                {STATUS_TEXT[a.status]}
                {isLive(a.status) && a.total ? ` ${f.num(a.processed)}/${f.num(a.total)}` : ''}
              </span>
              <span className="mono muted">{f.dayMonthTime(a.createdAt)}</span>
            </Link>
          ))}
        </>
      )}
    </>
  );
}
