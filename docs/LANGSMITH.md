# LangSmith tracing

Splitzy exports allowlisted backend telemetry for real chats. Only the trusted synthetic evaluation runner can export prompts, decisions and supporting synthetic results. Browser requests cannot enable content export. Models, prompts, financial calculations, authentication and confirmation rules are unchanged.

## Setup

Create a LangSmith workspace and API key, then add these settings to the private root `.env`. Do not put the key in chat, source control or a `NEXT_PUBLIC_` variable.

```dotenv
LANGSMITH_TRACING=true
LANGSMITH_API_KEY=your-private-key
LANGSMITH_PROJECT=splitzy-dev
LANGSMITH_EVAL_PROJECT=splitzy-evals
LANGSMITH_ENDPOINT=https://api.smith.langchain.com
LANGSMITH_WORKSPACE_ID=
```

Use `https://eu.api.smith.langchain.com` for an EU workspace. Supply `LANGSMITH_WORKSPACE_ID` when required for your key, including organization-scoped keys. The endpoint must match the key's region. Missing credentials or an invalid endpoint disable tracing with a sanitized warning. Disabled tracing sends nothing. Restart `npm run dev` after changing configuration.

The opt-in flag is captured once during backend initialization. The backend then disables process-local automatic LangGraph/LangChain tracing flags and exports through the controlled adapter only. This does not rewrite `.env`. Scoped RunTree suppression alone was insufficient for this LangGraph version's asynchronous callbacks, so automatic tracing must remain disabled. Do not add automatic tracers or raw provider wrappers alongside the adapter.

## What appears in LangSmith

Each assistant message has one parent `assistant.turn`, with child spans for interpretation, Groq attempts, schema/semantic validation, reference/default resolution, MCP reads/split calculation, and rendering. The `splitzy-dev` project contains only random trace IDs, fixed stage/tool/action names, model/prompt versions, timings, repair/attempt counts, token counts when available, matching/default counts and sanitized error categories.

Real traces contain no chat text, group/member/account/expense IDs, names, emails, descriptions, financial amounts, raw filters, request headers or exception text. SDK runtime/environment metadata is omitted. No trace fields are added to public API responses.

The trusted runner uses `splitzy-evals`. Its traces include synthetic questions, context, decisions, query-service results and expense previews. It never reads Atlas. Synthetic local ledger queries are labeled `ledger.query`; actual application MCP operations are labeled `mcp.call`. Secret-named object fields and raw exceptions are excluded even from synthetic traces. Content exceeding the per-span cap is omitted.

## Local evaluation reports

```sh
# Uses your configured Groq key and account quota; no hosted dataset or scoring upload.
EVAL_LIMIT=3 EVAL_REPORT=.data/evals/traced-development.json node --import tsx scripts/evals/intent-run.ts
```

Scoring and release gates remain local and unchanged. Rows add optional `traceId`, `traceUrl`, `traceDeliveryStatus`, plus `traces` for multi-turn scenarios. Links are private workspace links obtained through the SDK, never public share links. Delivery status is `disabled`, `queued`, `delivered`, `failed` or `dropped`. Link discovery may fail independently of successful delivery; use the trace ID in LangSmith if needed.

The runner flushes for at most five seconds at normal completion, or two seconds on SIGINT/SIGTERM, then saves final delivery statuses. Pacing remains outside measured model latency. No datasets, gold answers, scoring feedback or hosted experiments are uploaded.

## Failure handling and verification

Uploads happen asynchronously after the application work. The adapter queues at most 32 completed traces, caps spans/content, uses bounded HTTP timeouts and a one-minute cooldown after a transport failure. Transport failures cannot invoke the model again or change ledger behavior. API shutdown flushes for at most two seconds within its existing shutdown deadline. Trace delivery is best-effort; requests and financial operations do not await LangSmith.

The pinned SDK hardcodes retry behavior for some endpoints, so the adapter converts failed HTTP requests to sanitized abort-class errors to prevent hidden retries. Debug logging is explicitly disabled. Upload failures log only a generic warning.

Mocked tests inspect SDK request bodies, nested traces, concurrent isolation, disabled tracing, missing credentials, rejected keys, server failures, hung transports, bounded flushing, token usage and duplicate-save protection. Existing financial/authentication/MCP and desktop/mobile browser regressions remain required.

After configuring credentials, send a normal application message and confirm its trace has empty inputs/outputs in `splitzy-dev`. Run one synthetic evaluation and confirm readable content and a matching local trace link in `splitzy-evals`. Live workspace verification is pending until credentials are supplied. Tracing does not establish that the chatbot's 95% accuracy target has passed.

References: [custom instrumentation](https://docs.langchain.com/langsmith/annotate-code), [privacy controls](https://docs.langchain.com/langsmith/mask-inputs-outputs), [custom LLM usage metadata](https://docs.langchain.com/langsmith/log-llm-trace).

## Approved real development content tracing

Set `LANGSMITH_TRACE_CONTENT=true` in the private root `.env` and restart the development server to include real chat messages, model context/decisions, expense previews and answers in `splitzy-dev`. This uploads names, descriptions and amounts to your configured LangSmith workspace. The local setting was enabled with your explicit approval. Earlier synthetic-only descriptions above describe the default behavior when this opt-in is off.

Production ignores this option and remains metadata-only. Secret-named object fields, request headers and exception text remain excluded. Existing traces with empty inputs/outputs cannot be filled retroactively; send a new message after restarting. Set the option to `false` and restart to return to metadata-only development tracing.
