# Splitzy

A shared expense ledger built as an AI engineering portfolio project. Milestone 1 provides the manual application. Milestone 2 adds a Groq/LangGraph expense assistant with persisted review and confirmation. See [assistant setup](docs/ASSISTANT.md). Milestone 3 adds an independent authenticated MCP server; see [MCP setup](docs/MCP.md). Hosted observability remains future work.

## Run the local demo

Requires Node 22.12+ and pnpm 11.25.0. No external accounts or API keys are needed.

```sh
pnpm install --frozen-lockfile
pnpm dev:demo
```

Open **http://localhost:3100** and choose **Explore the demo**. Port 3100 avoids an existing application on port 3000. The API listens on 127.0.0.1:4100. The demo downloads an official MongoDB 8.0.17 binary on first run and starts a real, local replica set on 127.0.0.1:27018. Records persist in `.data/mongo`. Stop with Ctrl+C before restarting it; only one demo process can use that database directory.

Synthetic accounts: `kaustubh@splitzy.demo`, `rahul@splitzy.demo`, `amit@splitzy.demo`, `pratik@splitzy.demo`. All use **SplitzyDemo123!**. Use Rahul’s account to demonstrate sending and recording a payment. Demo fixtures are labeled and are not isolated per visitor; public demo isolation belongs to Milestone 4.

## Local WhatsApp demo

Create a key in [Google AI Studio](https://aistudio.google.com/api-keys) for WhatsApp message interpretation. Add it to the private root `.env` and keep your existing Groq settings for the web chatbot.

```dotenv
GEMINI_API_KEY=your_google_ai_studio_key
GEMINI_MODEL=gemini-3.5-flash-lite
```

Use the free tier for synthetic evaluation and a paid project for real WhatsApp conversations containing personal or expense information. See [Google’s API data-use terms](https://aistudio.google.com/docs/terms). Start or restart the local demo to load the configuration.

```sh
pnpm dev:whatsapp
```

When the API prints **WhatsApp QR ready**, open the local pairing page at `apps/api/.data/whatsapp-pairing.html`. On the dedicated Splitzy phone, open **WhatsApp → Linked devices → Link a device** and scan the QR. Refresh the page if the code expires. Keep the process running. The paired session is stored under `apps/api/.data/whatsapp-session`; keep the pairing page and session files private.

From a second WhatsApp account, send `hi`, reply `NEW`, and enter your name. Say “I want to make a new group” to open the group name prompt, or use `CREATE Goa Trip` to create it directly. Say “invite a friend” to get a single-use link to forward. The friend sends the prepared message, replies `JOIN`, and provides their name if they are new. Existing web users can first use **Connect WhatsApp** in Account settings.

Send “add 500 for dinner,” review the shares, and tap **Save expense** or **Cancel**. To make a correction, send the new details and use the updated preview. If your WhatsApp client hides buttons, send `PREVIEW TEXT` and reply directly to that preview with `SAVE` or `CANCEL`. Send `MENU` to open the menu, or use `GROUPS` and `GROUP <number>` to choose a group by text.

Open the local web app and choose **Continue with WhatsApp**. Copy the one-time code and send it to the bot from your registered WhatsApp account within five minutes. Return to any tab in the browser where you requested the code to open the same groups and ledger. Only send codes you request yourself. The browser and bot share the demonstration database.

## Host WhatsApp on Render

The bot runs in the same Render web service as the API and uses its MongoDB Atlas database for encrypted pairing and Signal session data. Only one instance holds the WhatsApp connection. During a redeploy, the new API can start serving requests while the outgoing instance still holds the bot connection.

Use the repository root on Render with build command `pnpm install --frozen-lockfile --prod=false`, start command `node --import tsx apps/api/src/server.ts`, and health check `/health/ready`. Point the Vercel project's `API_URL` to the Render service's HTTPS origin. An external uptime check can use the Render service's `/ping` route.

In the Render service's **Environment** tab, add the variables below alongside the existing production `APP_ORIGIN`, `MONGODB_URI`, `JWT_SECRET`, authentication, and web chatbot settings.

```dotenv
NODE_ENV=production
DEMO_MODE=false
SPLITZY_WHATSAPP=true
WHATSAPP_SESSION_KEY=<64 hex digits>
WHATSAPP_PAIRING_TOKEN=<different 64 hex digits>
GEMINI_API_KEY=<server-side Gemini key>
GEMINI_MODEL=gemini-3.5-flash-lite
```

Run `openssl rand -hex 32` twice to generate the two secrets. Keep `WHATSAPP_SESSION_KEY` stable across deploys so the bot can read its stored session. `WHATSAPP_PAIRING_TOKEN` is the password used by the operator in the next step.

Open `/ops/whatsapp/pair` on the Render service's HTTPS URL. Use **splitzy** as the username and the pairing token as the password. On the dedicated bot phone, open **WhatsApp → Linked devices → Link a device** and scan the QR. When the page shows **Connected**, send `hi` from a second account. WhatsApp sign-in appears on the Vercel login page once the bot is connected.

## Use your MongoDB Atlas cluster

The root `.env` is prepared with a generated JWT secret and a blank MONGODB_URI. Add your Atlas-provided URI, including `/splitzy`, and leave DEMO_MODE=false. See [MongoDB setup](docs/MONGODB.md) for credentials, IP access, readiness checks and troubleshooting.

```sh
pnpm db:check
pnpm dev
# After startup, in another terminal:
pnpm db:check
```

Normal startup requires explicit database configuration. It refuses an existing nonempty database that has not been initialized by Splitzy, and never seeds Atlas. The original local demo is preserved independently. Transactions require Atlas or a local replica set; standalone mongod is insufficient. For local Docker instead, use `docker compose up -d --wait` and set MONGODB_URI to `mongodb://127.0.0.1:27017/splitzy?replicaSet=rs0`.

`pnpm dev` and `pnpm build` load the root `.env`; caller-provided environment variables take precedence. The frontend forwards `/api` to API_URL so credentials remain server-side and authentication uses same-origin HttpOnly cookies. The public configuration endpoint returns only demo-mode and Google-authentication availability flags. See [Google sign-in setup](docs/GOOGLE_AUTH.md) to configure optional Google credentials.

## What works

- Registration, password and Google sign-in, explicit password-confirmed Google linking, rotated refresh sessions, logout and session revocation.
- Group creation, renaming, archiving/restoring, single-use expiring invitations and owner-controlled removal of settled members.
- Expense creation and versioned editing, equal/exact shares, multiple separately split parts, search and date/category/payer filtering.
- Deterministic balances, simplified transfer suggestions, sender-recorded manual payments and payment reversal.
- Expense reversal/restoration and permanent audit history with before/after snapshots.
- Responsive ledger, mobile navigation, accessible Radix dialogs, keyboard controls and reduced-motion states.

## Architecture

`apps/web` is Next.js with React, Tailwind 4 and source-owned shadcn-style Button/Dialog primitives backed by Radix. React Hook Form drives forms; Zod validates shared request contracts. Fonts are self-hosted Manrope Variable.

`apps/api` is Express. It authenticates requests, enforces origin checks, validates inputs and delegates mutations to `packages/application`. That package owns Mongoose models, permissions and transactions. `packages/expense-core` contains pure allocation, balance and transfer calculations. `packages/contracts` owns Zod schemas and shared DTOs. Empty agent/MCP workspaces reserve the future application boundaries without pretending those features exist.

### Financial rules

- INR amounts are integer paise; decimal text is parsed without multiplying a binary floating-point amount.
- One payer per expense. Parts total the expense; each exact allocation totals its part. Duplicate/inactive participants are rejected.
- Equal splits allocate remainder paise in stable participant-ID order. Every amount is conserved.
- Net balance is paid minus allocated share, plus sent repayments minus received repayments. Positive means receivable. Balances are derived from ledger records.
- Transfer suggestions match debtors and creditors deterministically. They reduce transfers without guaranteeing the mathematical minimum and can change counterparties.
- Payments record what a sender reports having sent; no money moves and no bank verification occurs. Overpayments beyond net outstanding amounts are rejected.
- Removal requires zero balance. Historical records retain former members. Reinvite former participants before changing a historical expense or reversing a historical payment involving them, preventing inaccessible debt from reappearing.

### Write guarantees

Every group/expense/payment/invitation mutation requires an `Idempotency-Key` header (8–160 characters). Replaying a key with the same actor and operation returns its original result; a different payload returns 409. Domain writes, audit events and operation results commit together in a MongoDB transaction. Every financial mutation writes the group revision, serializing competing changes, and expense/group/payment revisions reject stale updates. Reversals preserve history.

Owners manage membership and group settings. Members can add expenses; only their creator or group owner may edit or reverse them. Only senders create payment records. The recorder or owner may reverse a payment. Membership and access are checked server-side on every operation.

## API

Base path: `/api/v1`. Browser authentication uses HttpOnly `splitzy_access` and `splitzy_refresh` cookies. Nonmatching Origin headers are rejected. Registration and login are rate limited. Passwords are bcrypt hashed; refresh tokens are hashed at rest, rotated, and revoked as a family on replay.

| Method     | Path                                   | Behavior                                  |
| ---------- | -------------------------------------- | ----------------------------------------- |
| GET        | /config                                | Public demo and Google-auth flags         |
| POST       | /auth/register, /auth/login            | Establish session                         |
| POST       | /auth/refresh, /auth/logout            | Rotate or revoke session                  |
| POST       | /auth/google/start, /auth/google/link  | Start Google sign-in or explicit linking  |
| GET        | /auth/google/callback, /auth/providers | Complete Google flow or inspect providers |
| GET        | /auth/me                               | Current user                              |
| GET, POST  | /groups                                | List or create groups                     |
| GET, PATCH | /groups/:id                            | Ledger detail or versioned settings       |
| POST       | /groups/:id/expenses                   | Create allocated expense                  |
| PATCH      | /groups/:id/expenses/:expenseId        | Versioned edit, reverse or restore        |
| POST       | /groups/:id/settlements                | Record sender’s payment                   |
| PATCH      | /groups/:id/settlements/:settlementId  | Versioned reversal                        |
| POST       | /groups/:id/invitations                | Generate one-use link                     |
| DELETE     | /groups/:id/invitations/:inviteId      | Revoke link                               |
| POST       | /invitations/accept                    | Join after authentication                 |
| DELETE     | /groups/:id/members/:userId            | Remove settled member                     |

Errors use `{error:{code,message}}`. Amounts in request/response bodies are paise. PATCH requests carry the current `version`. Expense actions select exactly one of `expense`, `reverse:true`, or `restore:true`.

## Verify

```sh
pnpm typecheck
pnpm lint
pnpm test
pnpm build
pnpm exec playwright install chromium
pnpm test:e2e
# Alternatively, use installed Google Chrome:
PLAYWRIGHT_CHANNEL=chrome pnpm test:e2e
```

API tests start a separate disposable MongoDB replica set; they do not touch your demo/database. Browser tests create clearly named local test accounts/groups. CI runs type checks, lint, financial/API tests, build and desktop/mobile browser tests. `pnpm format` formats source.

## Delivery boundaries

Milestones 1 and 2 are implemented locally; live Groq verification requires a configured key. No site has been published. Password reset, email delivery/verification, provider unlinking, live collaboration push, API pagination and public MCP OAuth deployment are not included. Invitation links are copied and shared manually. Normal startup requires an explicit database URI and a strong JWT secret in every environment; production also requires HTTPS and correct APP_ORIGIN. Deployment hardening and isolated hosted demo sessions remain Milestone 4.
