// A post as the collector keeps it: only these five fields of 4chan's JSON are ever read. The rest (the name, the tripcode,
// the poster's country flag, the file and its name, the poster id) is dropped where the JSON is parsed (transform.ts), so no
// later step can store it by mistake. 4chan posts are anonymous and dredge4us did the same.
export interface ChanPost {
  no: number; // the post's number, unique on its board
  resto: number; // the number of the thread it is in; 0 for the thread's first post
  time: number; // unix seconds, UTC
  sub?: string; // the subject, on the first post only (HTML-escaped text)
  com?: string; // the comment, as HTML; missing on a post that is only a picture
}

// A live thread as the catalog shows it: only what is needed to decide whether to read it. The catalog also has the first post's
// name, tripcode, flag and file; none of it is read (transform.ts, parseCatalog).
export interface CatalogThread {
  no: number; // the thread's number: the number of its first post
  replies: number; // the replies 4chan counts
  lastModified: number; // unix seconds of the last activity
  newestNo: number; // the number of the newest post in the thread: the newest of the (up to five) last replies, or the thread's own
  sticky: boolean;
}
