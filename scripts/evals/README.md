# Splitzy question-answer evaluation

`cases.json` contains 120 synthetic questions: 80 development and 40 held-out. Each scenario family has four paraphrases and appears in only one split. `fixture.json` contains synthetic expense, allocation, historical-member and repayment data. The fixture includes reversed expenses/payments and duplicate first names. Additional deterministic tests cover empty groups and tied rankings.

Normal CI runs gold query results without contacting a model. Live evaluation imports the same interpreter, reference resolver and read service as the app. It never connects to MongoDB or uses personal Atlas records.

```sh
# From repository root; root .env is loaded privately.
EVAL_SPLIT=development EVAL_FAMILY_SAMPLE=1 EVAL_RUNS=1 node --import tsx scripts/evals/run.ts
# Full release evaluation: 40 questions, three independent runs.
EVAL_SPLIT=heldout EVAL_RUNS=3 node --import tsx scripts/evals/run.ts
```

Reports are saved to ignored `.data/evals/`. Override `EVAL_REPORT` to select a local path. `EVAL_DELAY_MS` defaults to 18000 to accommodate the observed Groq account's 8000-token/minute limit; a full run is deliberately slow. `EVAL_LIMIT` supports smoke tests. Subset reports never pass the 120-result release gate.

Reports include exact query-plan matching, end-to-end numerical checks against gold totals, clarification accuracy, latency, available token usage and provider failures. Provider failures remain in the overall accuracy denominator and are also reported separately. A passing release requires at least 114/120 correct results; automated group-authorization and financial tests must also pass. The percentage measures this finite synthetic benchmark, not universal correctness.

Do not tune prompts on held-out failures and then report the same set as unseen. Record dataset/prompt/model versions and retain failed attempts alongside successful runs. No hosted tracing is enabled.

## Compare WhatsApp’s Gemini model with the web app’s Groq model

The intent runner sends both providers the same synthetic fixture, scenario order, and conversation turns. It scores both with the same reference resolver and financial functions. Put `GROQ_API_KEY` and `GEMINI_API_KEY` in the private root `.env` and run these commands from the repository root.

```sh
export EVAL_CASE_IDS=heldout-read-0,heldout-expense-1,heldout-correction-2,heldout-ambiguity-1
LANGSMITH_TRACING=false EVAL_PROVIDER=groq EVAL_SPLIT=heldout EVAL_DELAY_MS=40000 EVAL_REPORT=.data/evals/whatsapp-groq-smoke.json node --import tsx scripts/evals/intent-run.ts
LANGSMITH_TRACING=false EVAL_PROVIDER=gemini EVAL_SPLIT=heldout EVAL_REPORT=.data/evals/whatsapp-gemini-smoke.json node --import tsx scripts/evals/intent-run.ts
unset EVAL_CASE_IDS
```

The smoke run covers a read, an expense draft, a correction, and a request that needs clarification. Compare the scenario IDs, pass counts, provider failures, and latency in the local reports. For the full comparison, leave `EVAL_CASE_IDS` and `EVAL_REPORT` unset in both commands. Add `EVAL_RUNS=3` for the full release test.
