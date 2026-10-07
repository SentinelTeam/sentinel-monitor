import type { newsArticles } from '../../../store/schema';

// A row ready to insert into news_articles; every news collector produces these.
export type NewsArticle = typeof newsArticles.$inferInsert;
