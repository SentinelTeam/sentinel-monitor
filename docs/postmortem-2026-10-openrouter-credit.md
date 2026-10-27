# Postmortem: analysis stopped when the OpenRouter credit ran out

Times are UTC unless marked local. Local time is UTC-3.

## Summary

The analysis pipeline made no paid calls for 48.6 hours (Sun 25 Oct 14:15 UTC to Tue 27 Oct 14:48 UTC) because the OpenRouter credit ran out. OpenRouter was set to add $50 whenever the balance fell below $5, but the card behind it ran out of funds, so that top-up failed. I found it by hand, when I went to check the daily report on the online page. A watcher that posts to Slack now covers this case.

## 1. Timeline

| When | What |
| --- | --- |
| Sun 25 Oct 06:13 UTC | The daily report for 25 Oct is created. It was generated before the outage. |
| Sun 25 Oct 14:15 UTC | Last paid call in `llm_spend`. Credit reaches zero; OpenRouter answers every call with 402. |
| Mon 26 Oct ~06:10 UTC | The daily report runs at about 06:10 UTC every day. This is the first scheduled run after the credit ran out, and it fails: the report for 26 Oct is never created. No paid calls all day. |
| Mon 26 Oct ~23:30 local | I go to read Monday's report, find it missing and notice the stall. I find the cause: the automatic $50 top-up could not charge the card, which had no funds. |
| Mon 26 Oct 23:56 local | I commit the first version of the Slack watcher (`d1c58b6`), the same night I noticed. |
| Tue 27 Oct 00:34 local | I tell my manager in the status report I send at the end of each day (a late-night one, due Monday). |
| Tue 27 Oct 11:49 local | My manager reloads the card. |
| Tue 27 Oct 14:48 UTC (11:48 local) | In the same minute I top up the OpenRouter balance by hand, since funding the card had not put credit on the service. This starts the service: first paid call after the gap, and everything works. |
| Tue 27 Oct 15:22 UTC | The daily report for 27 Oct is created. |

Outage length: 48.6 hours, measured from the gap in `llm_spend`. It was the only gap over 3 hours in the last 8 days.

Impact: no new items were analysed for the whole window, and the daily report for Mon 26 Oct is missing. Collectors kept running, so the items waited in the queue and were processed after the top-up. Nothing was lost, which is why the queue for analysis is large afterwards.

## 2. How I was alerted

I was not. I noticed the stall when I went to read the Monday report and it was missing. That was about 36 hours after the last paid call. Fixing it took about another 12 hours, from 23:30 Monday to 11:49 Tuesday. I had to tell my manager, who owns the card, and he funded it the next morning. After that, the automatic $50 top-up did not run, so I topped up the balance by hand. The service resumed working properly.

## 3. Why the models were out of date

I was prototyping with Claude Code and took the models it suggested. I did not go out of my way to check for newer ones, and GPT-6 (Sol and Luna) was only 12 days old, so it was not on my mind.

| Date | Event |
| --- | --- |
| 2026-07-09 | `gpt-5.6-luna`, `gpt-5.6-sol` listed on OpenRouter |
| 2026-09-22 | `gpt-6-luna`, `gpt-6-sol` listed (same tiers, about half the price per token) |
| 2026-09-29 | `gpt-6.1-sol` listed |
| 2026-10-04 | First pipeline commit (`5728dfa`) picks `gpt-5.6-luna` and `gpt-5.6-sol`. GPT-6 had been out for 12 days, and 5.6 for about three months. |
| 2026-10-26 | `gpt-6.1-terra` listed |
| 2026-10-27 | Defaults moved to GPT-6 (`3e2d46f`), 35 days after GPT-6 appeared and 23 days after the first pick |

## 4. What we changed, and what is next

### Done

- **Credit watcher** (`analyze/watch-run.ts`): posts to Slack when credit is used up, when runway is under 2 days, when no paid call has happened for 60 minutes, and when a collector goes stale.
- **Models**: cheap jobs on DeepSeek with pinned hosts, strong jobs on `gpt-6-sol`.
- **Docs**: deploy runbook and corrected status page.

### Proposed

- A second payment method on the OpenRouter account (auto top-up of $50 below $5 already exists; it depends on one card)
- A separate OpenRouter API key for Sentinel Monitor (the one in use was the one I used for my regular work, so its credit and spend were shared)
- An alert when the automatic top-up fails or the balance stays low, sent to the people who can fund the card
- Models, effort and hosts editable from Settings (admin only)
- Cost per call by job on the status page
- Before choosing a model, list OpenRouter's newest models of the same families with prices (a small script), and write the date and reason of each choice next to it in `analyze/config.ts`
- Monthly model and price review.
- Replay test of candidate models against stored `sol` decisions

***

After the review the cheap jobs moved to DeepSeek and the strong jobs to `gpt-6-sol`. First data shows `gpt-6-sol` about 37% cheaper per call, while DeepSeek flash emits about 2.5k reasoning tokens per call, so its saving over `gpt-6-luna` is not yet proven. The prompts were written for 5.6, so scores on the new models may differ.