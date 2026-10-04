// Check every configured Reddit key with one harmless read. Prints no secrets.
// Run: pnpm collect:reddit:check
import { loadKeys, RedditClient } from './client';

interface About {
  data: { display_name: string; subscribers: number };
}

for (const key of loadKeys()) {
  const client = new RedditClient(key);
  try {
    const about = await client.get<About>('/r/worldnews/about');
    console.log(
      `key ${key.slot} (u/${key.username}): OK · r/${about.data.display_name} has ${about.data.subscribers.toLocaleString()} subscribers · budget ${client.remaining} left, ${client.used} used, resets in ${Math.round((client.resetAt - Date.now()) / 1000)}s`,
    );
  } catch (e) {
    console.log(`key ${key.slot} (u/${key.username}): FAILED · ${(e as Error).message}`);
    process.exitCode = 1;
  }
}
