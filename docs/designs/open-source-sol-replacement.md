# An open-weight model in place of sol

**Researched 2026-10-27. Nothing is switched: sol is `gpt-6-sol` ($2 / $10 per million tokens, about $19 a day at our volume). The routing to try it is built (`analyze/lib/routing.ts`); trying it needs OpenRouter credit.**

The manager asked (2026-10-27) to move luna to DeepSeek (done: `deepseek-v4-flash`, see below), update sol to GPT-6 (done), then look into open-source replacements for sol. This is the third.

## Candidate

**`deepseek/deepseek-v4-pro-0813`**, DeepSeek's newest Pro model, on hosts in the US and the EU. At our stage 2 volume (80 M tokens in and 16 M out over 15 days) at list prices:

| Host | Where | Price in / out per M | Per day | Seen on 2026-10-27 |
|---|---|---|---|---|
| deepinfra | US | $1.30 / $2.60 | about $10 | fp8, JSON schema, 100% uptime, 1,200 requests in 30 min |
| nebius | EU | $1.32 / $3.96 | about $11 | fp8, JSON schema, 100% uptime |
| coreweave | US | $1.31 / $3.96 | about $11 | fp8, JSON schema, 117 tokens/s |
| together | US | $1.32 / $3.96 | about $11 | JSON schema, 119 tokens/s, 100% uptime |
| sail-research | US | $0.45 / $0.80 | about $3 | **fp4**, JSON schema, 6,000 requests in 30 min |
| DeepSeek's own API | China | $0.66 / $1.98 | about $6 | busiest (81,000 requests in 30 min), no JSON-schema flag |

Stage 2 needs about 200 calls per 30 minutes: volume is not the limit for any of them. The first four are the default pin (`DEFAULT_ROUTES`). Not used: baidu's and streamlake's "50 to 89% off" prices are temporary promotions on Chinese hosts.

To try it, in the server's `.env`: `MODEL_REVIEW=deepseek/deepseek-v4-pro-0813` (the host pin comes with the model name). Back: remove the line.

## What is not known

- **Quality.** Nothing has been run. Stage 2 decides what is kept, its importance and the summaries everything downstream uses; sol rejects 84% of what it sees. A weaker model could quietly miss real events.
- **China-related items** (Taiwan, the PLA, Xinjiang, Hong Kong): Chinese-trained models are known to refuse, soften or skew on them. Put a slice of them in any test.
- **fp4** (sail-research) trades accuracy for price: not for this stage without a test.
- **Data.** Pinned to US and EU hosts nothing goes to China. Whether those hosts keep prompts was not checked (`PROVIDER_DATA_COLLECTION=deny` refuses those that do, but a list with no host left fails every call).
- **One snapshot** of uptime and speed. The watcher says if the analysis stops paying for calls; a fallback host list is the protection.

## How to test it (needs credit, about $1 per candidate)

Replay a sample of about 300 stage 2 items, stratified (kept, rejected, importance 8 or more, every kind, 30 about China), through the candidate and compare with what sol decided (183,000 decisions are stored): agreement on keep or reject, the importance gap, how many of sol's items rated 8 or more it rejects, answers that fail the schema, tokens and cost per call. Decide on those, not on price. The tool is not written.

## Already moved: luna to `deepseek-v4-flash`

Stage 1 (and the ask filter, places and the original-source search) run on `deepseek/deepseek-v4-flash`, pinned to deepinfra, parasail and digitalocean (US, fp8, 99.9% uptime or better; deepinfra served 90,000 requests in 30 minutes). Estimate: about $20 a day on `gpt-6-luna`, about $10 here, **if** DeepSeek emits as many tokens as luna did; stage 1's cost is two thirds output and reasoning tokens are billed as output, so this is the number to watch. Also unknown: its scores (stage 1's pass score of 5 sits on luna's), the pass rate (4.1%) and its behaviour on China-related items. To go back: `MODEL_TRIAGE`, `MODEL_ASK_FILTER`, `MODEL_PLACES` and `MODEL_ORIGINAL` set to `openai/gpt-6-luna`.
