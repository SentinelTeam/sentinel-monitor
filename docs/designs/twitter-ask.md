# Ask over a list

Two questions put to the tweets of a list or of some accounts: which tweets count, and what the answer should say. A worker judges the tweets with a cheap model, then a stronger model writes one answer that cites the tweets it used.

**Not yet run against a real model.** The two prompts are first drafts and the costs below are estimates. See [open-questions.md](../open-questions.md#ask-over-a-list).

## One ask, from question to answer

![The Ask page posts two questions and a scope; the API counts the tweets and inserts the ask; a worker claims it, filters the tweets 25 at a time, writes one summary and saves it; every call is recorded in llm_spend](../img/twitter-ask-flow.png)

- **Who.** Analysts and administrators, signed in.
- **Scope.** A list or some accounts, over the last 1 to 30 days (7 by default). A tweet retweeted by several accounts counts once, as its original.
- **The page never waits on the model.** It creates the ask, then reads it every two seconds.
- **The filter does not use the stage 1 scores.** They measure relevance to global risks, so filtering by them would bias any other question.
- **Text.** A model sees up to 600 characters of each tweet.

## The states of an ask

![An ask is queued, then filtering, then summarizing, then done; it can fail after three bad answers and be cancelled before it is done](../img/twitter-ask-states.png)

The rows in `ask_items` are the progress, not a counter held by the worker: a crash loses at most the batch in flight, and a restart never pays for a tweet twice.

## Running it

```bash
pnpm analyze:asks        # the worker (compose service `asks`); it also works on the event lookups
```

| Route | Does |
|---|---|
| `POST /twitter/asks` | Makes an ask; answers with its id, the number of tweets and a cost estimate |
| `GET /twitter/asks`, `GET /twitter/asks/:id` | The asks, and one ask with its progress, answer and tweets |
| `DELETE /twitter/asks/:id` | Cancels an ask that is not done |

## Files

```
api/twitter/asks-store.ts              making an ask: picks its tweets, refuses more than 10,000
api/twitter/routes.ts                   the routes
analyze/steps/ask.ts             one slice of work: a few filter batches, or the summary
analyze/lib/ask.ts               the answers' shapes, the citations, the cost estimate
analyze/commands/asks.ts         the worker's loop
analyze/prompts/ask-filter.v1.md, ask-summary.v1.md
store/schema/asks.ts             ask_jobs, ask_items
frontend/ask/                    the Tweet lists tab of Research
```

The numbers (the 10,000 limit, batches of 25, the newest 400 in a summary, the 5-minute lease, 3 attempts) are `ASK` in `analyze/config.ts`.
