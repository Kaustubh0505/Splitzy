# Milestone 2: expense assistant

Set `GROQ_API_KEY` locally in the private root `.env`, then restart `npm run dev`. Optional `GROQ_MODEL` defaults to `openai/gpt-oss-20b`; choose a Groq model supporting JSON object output. Never put keys in chat, source control, or NEXT_PUBLIC variables. No key means the manual app continues working and the assistant explains configuration is needed.

Open a group, then choose the circular **Ask Splitzy** logo button at the bottom right. The dialog names the current group and automatically uses its context; the dashboard has no assistant entry point. Ask for group balances, search expenses with date ranges, summarize a group, or describe an expense. The assistant asks clarification questions when context is missing. Only expense creation is a write tool in this milestone. Edits, settlements and member changes remain manual.

Review the group, payer, amount, date, category and deterministic participant shares, then **Confirm and save**, or cancel. Pending proposals expire after ten minutes. Group membership and financial validation run again when saving. Repeated confirmations use the same application idempotency key. Confirmation uses a persisted server proposal, never client-supplied expense data or the model's claim of approval. If interrupted during saving, retry confirmation to recover using the same operation key.

LangGraph runs structured interpretation and validation. Zod validates each decision; authorized application services perform reads and writes. MongoDB persists bounded conversation history and approval state for 30 days; opening the dialog resumes the latest conversation belonging to the current user and group. This implementation uses an explicit MongoDB approval state machine, not LangGraph interrupts/checkpointers. MCP transport is Milestone 3.

Messages and authorized group names/member names are sent to Groq. Ledger expenses are read by server tools, not sent wholesale to the model. No passwords, session tokens, emails or provider credentials are included in the prompt. Group names and model output are untrusted. No transcript/provider failure logging or hosted tracing is enabled by default.

Automated integration tests use mocked inference and disposable local MongoDB. Browser tests intercept every API request and never write Atlas. Run `pnpm test`, `pnpm typecheck`, `pnpm lint`, `pnpm build`, and `PLAYWRIGHT_CHANNEL=chrome pnpm exec playwright test tests/e2e/assistant.spec.ts`. Live Groq quality evaluation remains pending a configured key; mocked tests establish tool safety, not natural-language accuracy. LangSmith and broader live evaluation datasets remain follow-up work.

## Verification results

77 automated tests passed, including 9 assistant integration cases; lint, TypeScript and the production build passed. Mocked desktop and mobile confirmation flows passed. Screenshots were reviewed in `.impeccable/review/assistant-desktop.png` and `assistant-mobile.png`. The mobile test waits for authenticated page readiness before opening navigation. No live model or Atlas writes were used for these tests.

## Group isolation

Conversations have immutable group IDs. Create requests require `{groupId}`; `/assistant/latest` and conversation retrieval require a `groupId` query parameter; message and decision requests include `groupId` in the body. Responses carry their group ID. The server checks ownership, matching group scope, and active membership on every operation. Model decisions targeting any other group are rejected, including groups the same user belongs to. Only current-group member names and identity enter the prompt. Archived groups permit reads but reject expense creation.

An additive user/group/creation-time index supports scoped history. Legacy conversations without group context stay stored until normal expiry but cannot be resumed or approved; they are excluded from latest history. No automatic reassignment or backfill occurs.

Group-scope verification: 85 automated tests pass, including cross-group output rejection, history isolation, legacy handling, revoked membership and archived reads. Desktop/mobile checks cover dashboard absence and group-labelled previews. Live questions without a group name correctly return the open group's totals and balances; preview/cancel checks do not save ledger records.
