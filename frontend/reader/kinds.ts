// The colour class of each kind of item (styles in globals.css): comments and posts are both Reddit.
export const KIND_CLASS = {
  news_article: 'news',
  tweet: 'tweet',
  reddit_post: 'reddit_post',
  reddit_comment: 'reddit_post',
  chan_post: 'chan',
  forum_comment: 'news', // a forum's post is a news article: its comment has the news colour
} as const;
