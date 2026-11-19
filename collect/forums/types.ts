// What the forum's GraphQL answers look like: only the fields we ask for (see fetch.ts).
export interface ForumUser {
  displayName: string | null;
  slug: string | null;
}

// `markdown` is the whole text with the structure and the LaTeX source kept. `plaintextMainText` is cut at 2000 characters by the
// forum, so it is only a fallback for the rare item with no markdown.
export interface ForumContents {
  markdown: string | null;
  plaintextMainText: string | null;
}

export interface ForumPost {
  _id: string;
  title: string;
  postedAt: string; // ISO
  pageUrl: string;
  url: string | null; // set on a link post: the page it links to
  draft: boolean | null;
  af: boolean | null; // also on the Alignment Forum
  user: ForumUser | null;
  tags: { name: string }[] | null;
  contents: ForumContents | null;
}

export interface ForumComment {
  _id: string;
  postId: string | null;
  parentCommentId: string | null;
  postedAt: string;
  baseScore: number | null;
  deleted: boolean | null;
  retracted: boolean | null;
  pageUrl: string;
  user: ForumUser | null;
  contents: ForumContents | null;
}
