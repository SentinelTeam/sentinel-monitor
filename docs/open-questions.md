# Open questions

What is not decided yet, by design. Each design's own document says how it works today; this file keeps the questions that are still open, so the designs read as descriptions.

## Analysis pipeline

See [analysis-pipeline.md](designs/analysis-pipeline.md).

1. **Thresholds.** Whether 5 and 6 are right. Pick from a measured sample of real items, not by guess.
2. **Stage 2 models and batch size.** One item per call, or about 5? Which model?
3. **Report size.** How many items at most go into one report call, and what the desk sections do when a desk has hundreds.
4. **Late news.** Whether a report may be re-generated for a day (a second `digests` row for the same date).
