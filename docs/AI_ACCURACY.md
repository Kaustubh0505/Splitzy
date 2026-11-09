# Splitzy AI accuracy implementation and verification

The question-answering pipeline now includes typed read tools, deterministic name/date resolution, persistent query and clarification state, strict structured output with one bounded repair, and same-group expense evidence links. Expense creation remains preview-and-confirm.

## Verification

- 207 automated tests passed, including exact gold numerical results, group boundaries, query follow-ups, clarification recovery, date boundaries, aggregation and release-gate integrity.
- Six desktop/mobile browser tests passed, including evidence filtering and group switching.
- Lint, TypeScript and production build passed.
- Evaluations used only synthetic records, never personal Atlas data or writes.

## Live benchmark

Model: `openai/gpt-oss-20b`. Prompt: `group-reads-v2`.

Forty held-out questions were run three times: **90/120 passed (75.0%)**. Provider failures: **12**. P95 measured request latency: **1531 ms**, excluding inter-request pacing.

**The 95% release gate did not pass.** No claim of 95% accuracy or production deployment is made. Failures include confusing personal paid totals with generic totals, unnecessary or incorrect filters, and provider responses rejected as unavailable. Exact arithmetic is tested separately from choosing the user's intended query.

The conservative benchmark requires exact query-plan fields and gold numerical results. Some alternative plans can produce equivalent factual information and still fail this rubric. The recorded pre-change baseline passed 3/40 under legacy plan coverage, with 11 provider failures; changed capability coverage and request pacing mean this is not a controlled general-accuracy comparison.

The full synthetic dataset and runner are in `scripts/evals/`. Reports are local and ignored under `.data/evals/`. The attached JSON contains the full held-out results and failure categories. Prompts were kept fixed during held-out evaluation. A later tuning iteration should use the development set and validate against a fresh held-out set before claiming release readiness.
