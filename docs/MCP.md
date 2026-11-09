# Milestone 3: independent MCP server

Splitzy exposes an independently runnable MCP server with the official TypeScript SDK, Streamable HTTP and stdio. The API's assistant now discovers and calls `query_ledger` and `calculate_split` through an SDK MCP client using linked in-memory transports. Its authenticated user and open group are bound by trusted API code; model arguments cannot choose another actor or group. Normal `npm run dev` does not need an extra network service for internal assistant calls.

## Create a client credential

Start Splitzy normally, sign in, and open **Account settings → MCP connections**. Create a named token. Read-only is the default; enable **Allow expense and payment proposals** only when wanted. UI-issued tokens expire after seven days. Copy the token once into your MCP client's private configuration. Revoke it from Account settings when finished. The API stores only its SHA-256 hash and lists metadata, never the raw token again. Tokens are checked for expiry, revocation and account existence on each tool/resource/prompt call.

No Google password, OAuth client secret or Groq key is needed by an external MCP client. Never paste a token into chat, commit it, include it in a URL, or use a Splitzy browser JWT as an MCP token.

Token APIs, protected by the existing browser session and origin checks:

- `POST /api/v1/mcp/tokens` with `{name, scopes:["read"], days:7}`; optional `write` scope, maximum lifetime 30 days. Returns a one-time token.
- `GET /api/v1/mcp/tokens`: current user's active token metadata.
- `DELETE /api/v1/mcp/tokens/:id`: revoke an owned token.

## Streamable HTTP

From the project root:

```sh
npm run mcp
```

The server loads the private root `.env`, uses existing MongoDB, and listens at `http://127.0.0.1:4200/mcp`. Optional `MCP_PORT` selects a different port. Configure an external SDK-compatible client with this URL and `Authorization: Bearer <your-private-token>` using its secret store/header settings. The HTTP transport is stateless JSON response mode; GET and DELETE return 405. Browser-origin requests and non-loopback Host headers are rejected. Requests are bounded and rate limited.

This version uses manually configured personal access tokens, not OAuth discovery or dynamic registration. Clients requiring OAuth-only connection setup are not supported yet. There is no public deployment. For access from another machine use an SSH tunnel and the same local URL. Public HTTPS hosting, OAuth authorization-server integration, proxy configuration and per-tenant production quotas belong to deployment hardening.

## stdio

Run from the project root with `SPLITZY_MCP_TOKEN` set privately in your process environment:

```sh
npm run mcp:stdio
```

All protocol traffic goes to stdout; diagnostics go to stderr. The server resolves the root `.env` relative to its source, so external clients do not need the database URI in their configuration.

Example desktop-client configuration (replace the token locally):

```json
{
  "mcpServers": {
    "splitzy": {
      "command": "node",
      "args": [
        "--import",
        "/Users/kaustubhhiwanj/Splitzy/node_modules/tsx/dist/loader.mjs",
        "/Users/kaustubhhiwanj/Splitzy/apps/mcp-server/src/stdio.ts"
      ],
      "env": { "SPLITZY_MCP_TOKEN": "your-private-token" }
    }
  }
}
```

Use the absolute Node binary path if your desktop client's PATH does not include Node. Keep this configuration private.

## Tools and approval

Read tools: `get_groups`, `get_group_details`, `query_ledger`, `calculate_split`, `get_expenses`, `get_group_balances`, `get_settlement_history`, `optimize_settlement`.

Proposal tools: `create_expense`, `update_expense`, `reverse_expense`, `record_settlement`. All require `write`, a group ID and a caller-generated UUID `requestId`; reuse the same UUID on retries. Updates/reversals also require the current expense ID/version. Query and financial input schemas are shared with the application.

Proposal tools return a conversation/proposal ID and approval instructions; they do not change the ledger. Open that group in Splitzy and choose **Ask Splitzy** to review the proposed amount, payer, shares and operation. Updates show the existing expense. Confirm or cancel there. Proposals expire after ten minutes. There is deliberately no MCP approval tool. A read-only or leaked MCP token cannot approve proposals through the session-cookie API.

Confirmation invokes the same application services as the manual UI, preserving permission checks, version checks, archived-group rules, transaction/audit records and financial idempotency. Payment recording does not transfer money. Group creation, membership management and settlement reversal remain in the manual app; these tools do not bypass invitation acceptance or introduce permanent deletion.

## Resources and prompts

Resources: `splitzy://users/me/groups`, `splitzy://groups/{groupId}/details`, `splitzy://groups/{groupId}/expenses`, and `splitzy://groups/{groupId}/balances`.

Prompts: `review_group_spending`, `analyze_group_expenses`, `generate_monthly_summary`, `review_pending_balances`, `suggest_settlement_plan`. Each requires a group ID and checks access before returning a workflow prompt. Resources enforce the same membership and scope boundaries as tools.

## Verification

```sh
pnpm typecheck
pnpm lint
pnpm test
pnpm build
PLAYWRIGHT_CHANNEL=chrome pnpm exec playwright test tests/e2e/assistant.spec.ts tests/e2e/google.spec.ts
```

Integration tests use disposable local MongoDB. They cover protocol discovery, independent HTTP/stdio clients, missing/revoked/expired tokens, denied cross-group resources, read-only grants, proposal deduplication, browser approval and expense updates/reversal. Browser tests mock every API request and test token creation/revocation without creating real credentials or Atlas writes.

MCP integration does not change the earlier 75% live AI interpretation benchmark or make its 95% accuracy gate pass. Hosted observability and production deployment remain separate work.

References: [Official TypeScript SDK v1](https://ts.sdk.modelcontextprotocol.io/), [MCP Inspector](https://github.com/modelcontextprotocol/inspector).

## Verified result

216 full-suite automated tests passed, plus the added settlement-approval regression (217 total covered). TypeScript, lint and production build passed. All 22 targeted desktop/mobile browser checks passed. Independent SDK HTTP/stdio clients and the official Inspector 2.14.0 CLI successfully discovered the live disposable server’s tools. The legacy Inspector tag had an upstream packaging error; the current CLI compatibility check passed. No real tokens were minted and no Atlas records were modified by these checks.
