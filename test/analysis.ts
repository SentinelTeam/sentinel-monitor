// Test helpers for the analysis queue. Integration tests only (local test database).
import { client as sql } from '../store/db';

// Insert n news articles and a row in analyzable_items for each, in the given state. Returns the analyzable_items ids, oldest first.
export async function seedQueue(
  n: number,
  state = 'pending_1',
  title = 'PLA vessels reported near Kinmen',
): Promise<number[]> {
  const ids: number[] = [];
  for (let i = 0; i < n; i++) {
    const [a] = await sql<{ id: number }[]>`
      INSERT INTO news_articles (external_id, origin, title, body, published_at, collected_at, text_status)
      VALUES (${`q${Date.now()}-${Math.random()}`}, 'rss:test', ${`${title} ${i}`}, 'Details of the report.', now(), now(), 'kept')
      RETURNING id::int`;
    const [q] = await sql<{ id: number }[]>`
      INSERT INTO analyzable_items (kind, news_article_id, state, enqueued_at)
      VALUES ('news_article', ${a!.id}, ${state}, now() + make_interval(secs => ${i}))
      RETURNING id::int`;
    ids.push(q!.id);
  }
  return ids;
}

let nextPostNo = 1_000_000;

// Insert a 4chan thread: its first post and its replies, as the live tier stores them. `replies[i].quotes` is the number of the post
// that reply answers (the >>12345 that opens it). With `queue`, each post also gets a row in analyzable_items, the first post in
// the state `queue.op` and the replies in `queue.replies`. Returns the ids of the chan_posts rows, the queue rows and the post numbers.
export async function seedChanThread(
  opts: {
    board?: string;
    subject?: string | null;
    op?: string | null;
    replies?: { text: string; quotes?: number }[];
    queue?: { op: string; replies: string };
    collectedAgo?: string;
    publishedAgo?: string;
  } = {},
): Promise<{ opId: number; replyIds: number[]; opQueueId?: number; replyQueueIds: number[]; postNos: number[] }> {
  const board = opts.board ?? 'g';
  const threadNo = nextPostNo++;
  const postNos = [threadNo];
  const insert = async (postNo: number, isOp: boolean, body: string | null) => {
    const [r] = await sql<{ id: number }[]>`
      INSERT INTO chan_posts (external_id, url, published_at, collected_at, board, thread_no, post_no, is_op, thread_subject, body)
      VALUES (${`${board}/${postNo}`}, ${`https://boards.4chan.org/${board}/thread/${threadNo}#p${postNo}`},
              now() - ${opts.publishedAgo ?? '1 minute'}::interval, now() - ${opts.collectedAgo ?? '1 minute'}::interval,
              ${board}, ${threadNo}, ${postNo}, ${isOp}, ${opts.subject === undefined ? 'A thread about something' : opts.subject}, ${body})
      RETURNING id::int`;
    return r!.id;
  };
  const opId = await insert(
    threadNo,
    true,
    opts.op === undefined ? 'The opening post says something about the border.' : opts.op,
  );
  const replyIds: number[] = [];
  for (const r of opts.replies ?? []) {
    const no = nextPostNo++;
    postNos.push(no);
    replyIds.push(await insert(no, false, r.quotes ? `>>${r.quotes}\n${r.text}` : r.text));
  }
  let opQueueId: number | undefined;
  const replyQueueIds: number[] = [];
  if (opts.queue) {
    const [q] = await sql<
      { id: number }[]
    >`INSERT INTO analyzable_items (kind, chan_post_id, state) VALUES ('chan_post', ${opId}, ${opts.queue.op}) RETURNING id::int`;
    opQueueId = q!.id;
    for (const id of replyIds) {
      const [r] = await sql<
        { id: number }[]
      >`INSERT INTO analyzable_items (kind, chan_post_id, state) VALUES ('chan_post', ${id}, ${opts.queue.replies}) RETURNING id::int`;
      replyQueueIds.push(r!.id);
    }
  }
  return { opId, replyIds, opQueueId, replyQueueIds, postNos };
}
