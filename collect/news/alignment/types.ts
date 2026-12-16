// A page that lists posts.
export interface Page {
  url: string;
  origin: string;
  format: 'openai' | 'anthropic' | 'anthropic-cards'; // how the page writes its list, see transform.ts
  tags: string[];
}

// A post as its page lists it.
export interface Post {
  url: string;
  title: string;
  description: string | null;
  published: Date;
  pdf?: boolean; // the link is a PDF, which the article text service cannot read
}
