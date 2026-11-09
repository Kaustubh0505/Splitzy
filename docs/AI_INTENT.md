# Group intent interpretation

The assistant extracts typed expense drafts. Application code supplies omitted payer (authenticated actor), active group participants, equal splitting, INR, local today, `Shared expense`, and category `Other`. Explicit references override defaults. Monetary strings are rupees; conversion, exact-share validation and allocation run in code.

Unfinished drafts live separately from read-query context on the conversation. New-expense previews accept corrections and read questions. A corrected preview receives a new proposal ID and expiry; ambiguous corrections invalidate approval. Read answers preserve a pending preview. Cancellation clears the draft. Existing external MCP update/reversal/payment proposals keep their existing review workflow.

The UI displays defaulted fields and keeps the composer enabled for new-expense corrections. Saving still requires the review button. Conversation versions, proposal IDs, membership checks and financial idempotency protect concurrent requests.

## Evaluation

`node --import tsx scripts/evals/intent-run.ts` runs synthetic development cases only. It never connects to Atlas. The dataset has 120 development and 60 held-out scenarios, including multi-turn corrections. Held-out reads add separate synthetic ledger entries. Old exposed cases remain regressions.

```sh
# Compare the same 40 development cases, sequentially to avoid shared quotas.
GROQ_MODEL=openai/gpt-oss-20b EVAL_LIMIT=40 EVAL_REPORT=.data/evals/intent-20b.json node --import tsx scripts/evals/intent-run.ts
GROQ_MODEL=openai/gpt-oss-120b EVAL_LIMIT=40 EVAL_REPORT=.data/evals/intent-120b.json node --import tsx scripts/evals/intent-run.ts
# Frozen pre-change prompt/schema, against the new development cases.
EVAL_BASELINE=1 EVAL_LIMIT=40 EVAL_REPORT=.data/evals/intent-baseline.json node --import tsx scripts/evals/intent-run.ts
# Run only after freezing the selected configuration.
EVAL_SPLIT=heldout EVAL_RUNS=3 EVAL_REPORT=.data/evals/intent-heldout.json node --import tsx scripts/evals/intent-run.ts
```

Reports contain prompt/model versions, dataset hash, per-case decisions/results, model/tool/total latency, repair counts, usage, unnecessary clarifications and provider failures. All reports stay under ignored `.data/evals/`. Partial runs cannot pass the gate. A provider rate limit stops evaluation instead of repeatedly calling the provider. Default pacing is 26 seconds between scenario turns and cases, excluded from reported latency; increase `EVAL_DELAY_MS` for a smaller account quota. Financial gold calculations and authorization are tested independently in normal CI.

The 95% target and three-second P95 target are acceptance goals, not measured claims. The older 75% report describes the earlier read-only benchmark and must not be attributed to this new iteration. No default model change is justified by incomplete comparisons; explicit `GROQ_MODEL` remains authoritative.

## Current verification status

Lint, TypeScript, production build, and six desktop/mobile Chrome checks pass, including keyboard correction submission and approval of the revised proposal ID. Automated tests cover default resolution, legacy-preview conversion, cancellation, read queries during previews, stale approvals and provider repair without leaking rejected output.

The exploratory 120B run on the earlier `group-intent-v3` prompt passed 34/40 development cases with no provider failures (P95 2639 ms). This is a small development result, not final accuracy. The 20B comparison was incomplete and encountered rate limits. The partial held-out run was superseded by the provider JSON-validation repair. The final paired model comparison and all 180 frozen held-out runs remain unverified. No model default was changed. Details are in local `.data/evals/intent-implementation-status.json`.
