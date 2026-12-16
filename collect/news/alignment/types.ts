// A page that lists posts. The format says how it writes its list, see transform.ts.
export type Page = { url: string; origin: string; tags: string[] } & (
  { format: 'openai' | 'anthropic' | 'anthropic-cards' } | { format: 'cards'; cards: CardSelectors }
);

// Where a post's parts are, as CSS selectors: `card` in the page, the others in the card. The card's first link is the post.
export interface CardSelectors {
  card: string;
  title: string;
  date: string; // an element whose text has the date, alone or among other words
  description: string;
}

// A post as its page lists it.
export interface Post {
  url: string;
  title: string;
  description: string | null;
  published: Date;
  pdf?: boolean; // the link is a PDF, which the article text service cannot read
}
