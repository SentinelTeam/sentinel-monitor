# Event lookup (Ask → Event lookup)

An analyst hears of something that just happened and asks "what do we have about it?". The page finds the kept items about it and has one
model write what they say, the different perspectives, and what is missing. Built 2026-11-12. **Not reviewed; the model's answer was never
read on real data** (see "Not checked").

## How it works (retrieval, then one model call)

1. **Embed the description** with the model that embedded the kept items (`NOVELTY.model`, `text-embedding-3-small`, 512 numbers).
2. **Search the kept items of the last N days** (1 to 30, default 3), two ways:
   - by meaning: the 60 nearest vectors in `item_embeddings` (pool `kept`, English or not: the vectors are multilingual);
   - by words: the 40 best title+summary matches for the description's words (names and places, which a vector can miss), by Postgres full-text
     search, computed on the fly (no index: about 30,000 rows for 30 days).
3. **Merge** (`analyze/lib/lookup.ts`, `mergeHits`): every candidate gets its similarity to the description. The bar is `minSimilarity` (0.35)
   and within `relativeBand` (0.3) of the best hit; a word hit needs two of the description's terms (one if it has one or two) and may be
   `wordSlack` (0.1) under the bar. Reciprocal rank fusion orders what is left. Nothing over the bar means no model call.
4. **Collapse copies** (`collapseCopies`): the same headline from many outlets (GDELT syndication) counts once, "+N copies" is shown, and the
   model is told. Without it one story filled a quarter of the 50 places meant for different perspectives.
5. **One model call** (`MODELS.askSummary`, prompt `lookup.v1.md`) reads at most 50 items (their stage 2 summary, source, kind, date, language)
   and writes three parts: *What we have*, *Perspectives*, *Gaps and disagreements*, with `[n12]` citations. Citations to an item that was not
   shown are taken out.

The page shows the answer, then **every item the model was given** (newest first, similarity, a mark on the ones the answer cites), so a miss
can be seen.

## Where it runs

`POST /lookups` (api/lookups.ts) inserts a row in `lookups` (migration `0020`); the **asks worker** (`pnpm analyze:asks`, compose service `asks`)
takes it within 5 seconds (lookups before ask slices), so the API holds no model key. The page polls every 2 seconds. Same rules as asks: a
provider failure counts nothing and gives the lookup back, three bad answers fail it, the cost counts toward `ANALYSIS_DAILY_CAP_USD`
(ledger stage `ask`), analysts and administrators only.

## Measured on the real vectors (2026-11-12, read only)

- 43,780 kept items, all with a vector; the newest vector minutes old; 10% non-English.
- Unrelated text scores 0.27 to 0.31 against the newest items; real matches 0.45 to 0.8. That is why the bar is 0.35 and not the first guess, 0.2
  (a nonsense description sent 47 items to the model; with the bar it sends 1).
- "Ebola passed 11,000 cases" (3 days): 43 items after collapsing copies, from NBC, CBS, RT, CIDRAP, the Congolese government and GDELT outlets.

## Not checked

- **The written answer** on real items: the prompt is untested with a real model (the tests use a fake). About 50 items of 700 characters is
  about 10,000 tokens in, so cents per lookup, not measured.
- Whether the 0.35 bar and the 50-item cap suit vague descriptions (a "China military" description still sends 50 items).
- Non-English items: found by meaning in the trial, but never read by the model.
- The page in a browser.

## Not built

A follow-up question over the same items; filters for source and kind; a live web search for what we do not have yet (Brave is already used by
`originals.ts`); a vector index (needed at about 100,000 vectors, see `store/schema/novelty.ts`); deleting old lookups; a model per job in
Settings (it uses the ask summary model).
