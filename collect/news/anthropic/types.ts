// A page the sitemap lists.
export interface SitemapEntry {
  url: string; // https://www.anthropic.com/news/claude-corps
  section: string; // news
  slug: string; // claude-corps
  modified: Date; // the sitemap's lastmod
}

// What a post's page says about itself, in its <head>.
export interface PostPage {
  title: string;
  description: string | null;
  published: Date;
  modified: Date | null;
}
