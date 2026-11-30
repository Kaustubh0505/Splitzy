# Milestone 2: expense assistant

Set `GROQ_API_KEY` locally in the private root `.env`, then restart `npm run dev`. Optional `GROQ_MODEL` defaults to `openai/gpt-oss-20b`; choose a Groq model supporting JSON object output. Never put keys in chat, source control, or NEXT_PUBLIC variables. No key means the manual app continues working and the assistant explains configuration is needed.

Open a group, then choose the circular **Ask Splitzy** logo button at the bottom right. The dialog names the current group and automatically uses its context; the dashboard has no assistant entry point. Ask for group balances, search expenses with date ranges, summarize a group, or describe an expense. The assistant asks clarification questions when context is missing. Only expense creation is a write tool in this milestone. Edits, settlements and member changes remain manual.

Review the group, payer, amount, date, category and deterministic participant shares, then **Confirm and save**, or cancel. Pending proposals expire after ten minutes. Group membership and financial validation run again when saving. Repeated confirmations use the same application idempotency key. Confirmation uses a persisted server proposal, never client-supplied expense data or the model's claim of approval. If interrupted during saving, retry confirmation to recover using the same operation key.

LangGraph runs structured interpretation and validation. Zod validates each decision; authorized application services perform reads and writes. MongoDB persists bounded conversation history and approval state for 30 days; opening the dialog resumes the latest conversation belonging to the current user and group. This implementation uses an explicit MongoDB approval state machine, not LangGraph interrupts/checkpointers. Milestone 3 now routes read queries and split previews through the official MCP client; see `docs/MCP.md`.

Messages and authorized group names/member names are sent to Groq. Ledger expenses are read by server tools, not sent wholesale to the model. No passwords, session tokens, emails or provider credentials are included in the prompt. Group names and model output are untrusted. No transcript/provider failure logging or hosted tracing is enabled by default.

Automated integration tests use mocked inference and disposable local MongoDB. Browser tests intercept every API request and never write Atlas. Run `pnpm test`, `pnpm typecheck`, `pnpm lint`, `pnpm build`, and `PLAYWRIGHT_CHANNEL=chrome pnpm exec playwright test tests/e2e/assistant.spec.ts`. The live v2 evaluation completed at 90/120 under the strict query-plan/numerical rubric; the 95% release gate remains failed. See `docs/AI_ACCURACY.md`. Mocked tests establish tool safety, not natural-language accuracy. LangSmith and broader live evaluation datasets remain follow-up work.

## Verification results

77 automated tests passed, including 9 assistant integration cases; lint, TypeScript and the production build passed. Mocked desktop and mobile confirmation flows passed. Screenshots were reviewed in `.impeccable/review/assistant-desktop.png` and `assistant-mobile.png`. The mobile test waits for authenticated page readiness before opening navigation. No live model or Atlas writes were used for these tests.

## Group isolation

Conversations have immutable group IDs. Create requests require `{groupId}`; `/assistant/latest` and conversation retrieval require a `groupId` query parameter; message and decision requests include `groupId` in the body. Responses carry their group ID. The server checks ownership, matching group scope, and active membership on every operation. Model decisions targeting any other group are rejected, including groups the same user belongs to. Only current-group member names and identity enter the prompt. Archived groups permit reads but reject expense creation.

An additive user/group/creation-time index supports scoped history. Legacy conversations without group context stay stored until normal expiry but cannot be resumed or approved; they are excluded from latest history. No automatic reassignment or backfill occurs.

Group-scope verification: 85 automated tests pass, including cross-group output rejection, history isolation, legacy handling, revoked membership and archived reads. Desktop/mobile checks cover dashboard absence and group-labelled previews. Live questions without a group name correctly return the open group's totals and balances; preview/cancel checks do not save ledger records.

## Accurate read answers (v2)

The assistant now uses strict Groq JSON Schema output generated from Zod. Reads support totals, counts, expense lists, paid amounts, allocated shares, current net balances, suggested settlements, recorded outgoing payments, category/payer breakdowns and rankings. Filters include description, payer, participant, category, inclusive dates and exact rupee amount comparisons. Code resolves names and relative dates; duplicate names require clarification. User timezone is used with Asia/Kolkata as the fallback. Last week means previous Monday–Sunday; last seven days includes today.

Validated query context and unresolved clarification drafts persist separately from chat text. Follow-ups reuse resolved absolute dates and re-query the ledger. Explicit new questions reset read context. At most two read queries run for comparisons. Invalid filter combinations and historical net balances produce a limitation/clarification, not an unfiltered financial answer. Schema errors have one repair attempt within the original 20-second deadline; authorization/rate failures are not retried.

Financial replies use deterministic templates and attach optional `evidence` to assistant messages, retaining `role`/`content` compatibility. Evidence contains the resolved query, group/timezone, full match count and aggregate total, up to 30 source expense IDs/rows and a truncation flag. **View matching expenses** opens those same-group filters in the existing ledger. Group boundaries, expense previews and approval remain unchanged. Old conversations default to empty query context.

See `scripts/evals/README.md` for the 120-question synthetic benchmark and explicit live runner. `.data/evals` reports remain local. Neither a model change nor mocked tests establish a live accuracy percentage; the 95% target is gated on the held-out results.

## Voice messages

Set `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` in the private root `.env` alongside the assistant's Groq configuration. Use Cloudflare's Workers AI API token template scoped to your account, then restart the API. [Cloudflare setup](https://developers.cloudflare.com/workers-ai/get-started/rest-api/)

In a group chat on HTTPS or localhost, choose **Record message**, allow microphone access, speak in English, and choose **Stop recording**. Capture stops after 30 seconds. An empty composer sends the transcript automatically. An existing draft receives the transcript for editing. Expense previews still require confirmation. Canceling or closing the chat discards an in-flight voice input.

The API passes the clip to Cloudflare Whisper Large V3 Turbo in memory. Splitzy stores no audio and sends no audio to LangSmith. A submitted transcript follows the same conversation storage and tracing settings as typed text. If voice is unavailable, typing still works.

For a live check, use ten short clips with fictional names and amounts in a test group. Measure stop-to-transcript at the transcription response and stop-to-preview when the review appears. Compare amounts and payers with the spoken commands and cancel the previews.
