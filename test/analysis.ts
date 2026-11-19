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

let nextRedditNo = 1;

// Insert a Reddit post and its comments, each comment in the queue in `state` (default pending_1). The post gets a row in the queue only when
// `postState` is given (none: the post has no verdict at all). Returns the ids of the post, its queue row and the comments' source and queue rows.
export async function seedRedditThread(opts: {
  postState?: string;
  comments: { text: string; state?: string; ageHours?: number; leased?: boolean }[]; // ageHours: how long ago it was published (default: now)
  subreddit?: string;
}): Promise<{ postId: number; postQueueId?: number; commentIds: number[]; commentQueueIds: number[] }> {
  const no = nextRedditNo++;
  const name = opts.subreddit ?? 'worldnews';
  const [sub] = await sql<{ id: number }[]>`
    INSERT INTO reddit_subreddits (name, discovered_via) VALUES (${name}, 'test')
    ON CONFLICT (name) DO UPDATE SET name = EXCLUDED.name RETURNING id::int`;
  const [post] = await sql<{ id: number }[]>`
    INSERT INTO reddit_posts (external_id, author, body, published_at, subreddit_id, title, permalink, content_hash)
    VALUES (${`t3_test${no}`}, 'someone', 'The post body.', now(), ${sub!.id}, ${`A post about something ${no}`}, ${`/r/${name}/comments/test${no}/`}, ${`h${no}`})
    RETURNING id::int`;
  let postQueueId: number | undefined;
  if (opts.postState) {
    const [q] = await sql<
      { id: number }[]
    >`INSERT INTO analyzable_items (kind, reddit_post_id, state) VALUES ('reddit_post', ${post!.id}, ${opts.postState}) RETURNING id::int`;
    postQueueId = q!.id;
  }
  const commentIds: number[] = [];
  const commentQueueIds: number[] = [];
  for (const [i, c] of opts.comments.entries()) {
    const [row] = await sql<{ id: number }[]>`
      INSERT INTO reddit_comments (external_id, author, body, published_at, post_id, parent_external_id, content_hash)
      VALUES (${`t1_test${no}_${i}`}, 'a commenter', ${c.text}, now() - make_interval(hours => ${c.ageHours ?? 0}), ${post!.id}, ${`t3_test${no}`}, ${`c${no}_${i}`})
      RETURNING id::int`;
    commentIds.push(row!.id);
    const [q] = await sql<{ id: number }[]>`
      INSERT INTO analyzable_items (kind, reddit_comment_id, state, enqueued_at, lease_owner, lease_expires_at)
      VALUES ('reddit_comment', ${row!.id}, ${c.state ?? 'pending_1'}, now() + make_interval(secs => ${i}),
              ${c.leased ? 'someone' : null}, ${c.leased ? sql`now() + interval '5 minutes'` : null})
      RETURNING id::int`;
    commentQueueIds.push(q!.id);
  }
  return { postId: post!.id, postQueueId, commentIds, commentQueueIds };
}

let nextForumNo = 1;

// Insert a forum post (a news_articles row, as collect/forums stores it) and its comments. Each comment gets a row in the queue in `state`
// when `state` is given. The post gets one only when `postState` is given. `ageHours`: how long ago the comment was published (default: now).
export async function seedForumThread(opts: {
  origin?: string;
  title?: string;
  postBody?: string;
  postState?: string;
  comments: { text: string; state?: string; ageHours?: number }[];
  collectedAgo?: string;
}): Promise<{ postId: number; postQueueId?: number; commentIds: number[]; commentQueueIds: number[] }> {
  const no = nextForumNo++;
  const origin = opts.origin ?? 'lesswrong';
  const [p] = await sql<{ id: number }[]>`
    INSERT INTO news_articles (external_id, origin, url, title, body, published_at, collected_at, text_status, text_ready_at)
    VALUES (${`post${no}`}, ${origin}, ${`https://forum.test/posts/post${no}`}, ${opts.title ?? 'Models that hide their goals'},
            ${opts.postBody ?? 'The post argues that evaluation awareness distorts what monitors can see.'},
            now() - interval '2 hours', now() - interval '2 hours', 'kept', now() - interval '2 hours')
    RETURNING id::int`;
  let postQueueId: number | undefined;
  if (opts.postState) {
    const [q] = await sql<
      { id: number }[]
    >`INSERT INTO analyzable_items (kind, news_article_id, state) VALUES ('news_article', ${p!.id}, ${opts.postState}) RETURNING id::int`;
    postQueueId = q!.id;
  }
  const commentIds: number[] = [];
  const commentQueueIds: number[] = [];
  let i = 0;
  for (const c of opts.comments) {
    const external = `c${no}-${i++}`;
    const [r] = await sql<{ id: number }[]>`
      INSERT INTO forum_comments (external_id, url, author, body, published_at, collected_at, post_id, score)
      VALUES (${external}, ${`https://forum.test/posts/post${no}?commentId=${external}`}, 'someone', ${c.text},
              now() - ${`${c.ageHours ?? 0} hours`}::interval, now() - ${opts.collectedAgo ?? '1 minute'}::interval, ${p!.id}, 3)
      RETURNING id::int`;
    commentIds.push(r!.id);
    if (c.state) {
      const [q] = await sql<
        { id: number }[]
      >`INSERT INTO analyzable_items (kind, forum_comment_id, state) VALUES ('forum_comment', ${r!.id}, ${c.state}) RETURNING id::int`;
      commentQueueIds.push(q!.id);
    }
  }
  return { postId: p!.id, postQueueId, commentIds, commentQueueIds };
}
