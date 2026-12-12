import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import { Client } from "langsmith";
import { convertToDottedOrderFormat } from "langsmith/run_trees";

export type Stage =
  | "assistant.turn"
  | "evaluation.turn"
  | "interpretation"
  | "groq.attempt"
  | "gemini.attempt"
  | "validation"
  | "resolution"
  | "mcp.call"
  | "ledger.query"
  | "render";
type Metadata = Record<string, unknown>;
export type TraceTicket = {
  traceId?: string;
  traceUrl?: string;
  traceDeliveryStatus:
    "disabled" | "queued" | "delivered" | "failed" | "dropped";
};
type Transport = Pick<Client, "createRun" | "getRunUrl">;
type Payload = Parameters<Client["createRun"]>[0];
type Context = {
  adapter: TracingAdapter;
  synthetic: boolean;
  captureContent: boolean;
  output?: unknown;
  ticket: TraceTicket;
  project: string;
  spans: Payload[];
  id: string;
  order: string;
  metadata: Metadata;
};
const context = new AsyncLocalStorage<Context>();
const actionValues = new Set([
  "query",
  "clarify",
  "draft_expense",
  "create_expense",
  "balances",
  "expenses",
  "summary",
]);
const toolValues = new Set(["query_ledger", "calculate_split"]);
const strings = new Set(["model", "prompt_version"]);
const numbers = new Set([
  "attempt",
  "repair_count",
  "matching_count",
  "default_count",
  "input_tokens",
  "output_tokens",
  "total_tokens",
]);
export function traceMetadata(raw: Metadata = {}) {
  const out: Metadata = {};
  for (const [key, value] of Object.entries(raw)) {
    if (
      strings.has(key) &&
      typeof value === "string" &&
      /^[a-zA-Z0-9_./-]{1,100}$/.test(value)
    )
      out[key] = value;
    else if (
      numbers.has(key) &&
      Number.isSafeInteger(value) &&
      Number(value) >= 0 &&
      Number(value) <= 1e9
    )
      out[key] = value;
    else if (key === "action" && actionValues.has(String(value)))
      out[key] = value;
    else if (key === "tool" && toolValues.has(String(value))) out[key] = value;
  }
  return out;
}
function content(value: unknown): Record<string, unknown> {
  try {
    const serialized = JSON.stringify({ value }, (key, v) =>
      /^(authorization|cookie|password|secret|apiKey|api_key|access_token|refresh_token|client_secret)$/i.test(
        key,
      )
        ? undefined
        : v,
    );
    return serialized.length <= 131072
      ? JSON.parse(serialized)
      : { omitted: true };
  } catch {
    return { omitted: true };
  }
}
function errorCategory(error: unknown) {
  const e = error as {
    name?: string;
    code?: string;
    status?: number;
    providerStatus?: number;
  };
  if (e?.providerStatus === 429) return "PROVIDER_RATE_LIMIT";
  if (e?.providerStatus === 401 || e?.providerStatus === 403)
    return "PROVIDER_AUTHORIZATION";
  if (e?.providerStatus === 404) return "PROVIDER_MODEL_UNAVAILABLE";
  if (e?.code === "AI_UNAVAILABLE") return "PROVIDER_UNAVAILABLE";
  if (e?.status === 401 || e?.status === 403) return "AUTHORIZATION";
  if (e?.status === 409) return "CONFLICT";
  if (e?.name === "ZodError" || e?.name === "SyntaxError") return "VALIDATION";
  return "OPERATION_FAILED";
}
export function annotateTrace(metadata: Metadata) {
  const c = context.getStore();
  if (c) Object.assign(c.metadata, traceMetadata(metadata));
}
export function traceSpan<T>(
  name: Stage,
  fn: () => T,
  input?: unknown,
  metadata: Metadata = {},
): T {
  const parent = context.getStore();
  if (!parent) return fn();
  if (parent.spans.length >= 128) return fn();
  const id = randomUUID(),
    start = Date.now(),
    order = convertToDottedOrderFormat(start, id).dottedOrder;
  const provider =
    name === "groq.attempt"
      ? "groq"
      : name === "gemini.attempt"
        ? "google"
        : undefined;
  const span: Payload = {
    id,
    name,
    run_type: provider
      ? "llm"
      : name === "mcp.call" || name === "ledger.query"
        ? "tool"
        : "chain",
    trace_id: parent.ticket.traceId,
    parent_run_id: parent.id,
    dotted_order: `${parent.order}.${order}`,
    project_name: parent.project,
    start_time: start,
    inputs: parent.captureContent ? content(input) : {},
    extra: { metadata: traceMetadata({ ...parent.metadata, ...metadata }) },
  };
  parent.spans.push(span);
  const child = {
    ...parent,
    id,
    order: span.dotted_order!,
    metadata: { ...traceMetadata({ ...parent.metadata, ...metadata }) },
  };
  const finish = (value: unknown, error?: unknown) => {
    span.end_time = Date.now();
    span.outputs = parent.captureContent ? content(value) : {};
    span.extra = { metadata: child.metadata };
    if (provider) {
      span.extra.metadata = {
        ...child.metadata,
        ls_provider: provider,
        ls_model_name: child.metadata.model,
      };
      const usage = Object.fromEntries(
        ["input_tokens", "output_tokens", "total_tokens"]
          .filter((k) => child.metadata[k] !== undefined)
          .map((k) => [k, child.metadata[k]]),
      );
      if (Object.keys(usage).length)
        Object.assign(span, { usage_metadata: usage });
      if (parent.captureContent) {
        span.inputs = (content(input).value as Record<string, unknown>) ?? {};
        span.outputs = error
          ? {}
          : {
              choices: [
                {
                  message: {
                    role: "assistant",
                    content: JSON.stringify(content(value).value),
                  },
                },
              ],
            };
      }
    }
    if (error) span.error = errorCategory(error);
  };
  try {
    const value = context.run(child, fn);
    if (value && typeof (value as any).then === "function")
      return Promise.resolve(value).then(
        (v) => {
          finish(v);
          return v;
        },
        (e) => {
          finish(undefined, e);
          throw e;
        },
      ) as T;
    finish(value);
    return value;
  } catch (error) {
    finish(undefined, error);
    throw error;
  }
}
export type TracingConfig = {
  enabled: boolean;
  apiKey?: string;
  endpoint: string;
  project: string;
  evalProject: string;
  workspaceId?: string;
  captureDevelopmentContent?: boolean;
};
export function tracingConfig(
  env: NodeJS.ProcessEnv = process.env,
): TracingConfig {
  const enabled = env.LANGSMITH_TRACING === "true",
    apiKey = env.LANGSMITH_API_KEY?.trim();
  let endpoint =
    env.LANGSMITH_ENDPOINT?.trim() || "https://api.smith.langchain.com";
  try {
    const url = new URL(endpoint);
    if (
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      url.pathname !== "/"
    )
      throw Error();
    endpoint = url.origin;
  } catch {
    if (enabled)
      console.warn(
        "LangSmith tracing disabled: configure a valid HTTPS endpoint.",
      );
    return {
      enabled: false,
      endpoint: "https://api.smith.langchain.com",
      project: "splitzy-dev",
      evalProject: "splitzy-evals",
    };
  }
  if (enabled && !apiKey)
    console.warn(
      "LangSmith tracing disabled: add LANGSMITH_API_KEY to the private root .env.",
    );
  return {
    captureDevelopmentContent:
      env.NODE_ENV !== "production" && env.LANGSMITH_TRACE_CONTENT === "true",
    enabled: enabled && !!apiKey,
    apiKey,
    endpoint,
    project: env.LANGSMITH_PROJECT?.trim() || "splitzy-dev",
    evalProject: env.LANGSMITH_EVAL_PROJECT?.trim() || "splitzy-evals",
    workspaceId: env.LANGSMITH_WORKSPACE_ID?.trim() || undefined,
  };
}
export class TracingAdapter {
  private client?: Transport;
  private queue = Promise.resolve();
  private pending = 0;
  private tickets = new Set<TraceTicket>();
  private closed = false;
  private abort = new AbortController();
  private cooldown = 0;
  constructor(
    private config: TracingConfig,
    transport?: Transport,
    fetchImplementation: typeof fetch = fetch,
  ) {
    try {
      if (config.enabled)
        this.client =
          transport ??
          new Client({
            apiKey: config.apiKey,
            apiUrl: config.endpoint,
            workspaceId: config.workspaceId,
            autoBatchTracing: false,
            omitTracedRuntimeInfo: true,
            debug: false,
            timeout_ms: 1500,
            callerOptions: { maxRetries: 0 },
            tracingSamplingRate: 1,
            fetchImplementation: async (url, init) => {
              try {
                const response = await fetchImplementation(url, {
                  ...init,
                  signal: AbortSignal.any([
                    this.abort.signal,
                    ...(init?.signal ? [init.signal] : []),
                  ]),
                });
                if (!response.ok) {
                  void response.body?.cancel();
                  throw Error();
                }
                return response;
              } catch {
                // This SDK version hardcodes retries; an abort-class error prevents retries and strips transport details.
                throw new Error("AbortError: LangSmith transport unavailable");
              }
            },
          });
    } catch {
      console.warn(
        "LangSmith tracing disabled: client configuration is unavailable.",
      );
    }
  }
  async turn<T>(
    synthetic: boolean,
    fn: () => Promise<T>,
    metadata: Metadata = {},
    input?: unknown,
    onTrace?: (ticket: TraceTicket) => void,
  ): Promise<{ value: T; trace: TraceTicket }> {
    const ticket: TraceTicket = { traceDeliveryStatus: "disabled" };
    if (!this.client || this.closed) {
      onTrace?.(ticket);
      return { value: await fn(), trace: ticket };
    }
    ticket.traceId = randomUUID();
    ticket.traceDeliveryStatus = "queued";
    onTrace?.(ticket);
    const start = Date.now(),
      order = convertToDottedOrderFormat(start, ticket.traceId).dottedOrder;
    const captureContent =
      synthetic ||
      (this.config.captureDevelopmentContent === true &&
        process.env.NODE_ENV !== "production");
    const root: Payload = {
      id: ticket.traceId,
      name: synthetic ? "evaluation.turn" : "assistant.turn",
      run_type: "chain",
      trace_id: ticket.traceId,
      dotted_order: order,
      project_name: synthetic ? this.config.evalProject : this.config.project,
      start_time: start,
      inputs: captureContent ? content(input) : {},
    };
    const c: Context = {
      adapter: this,
      synthetic,
      captureContent,
      ticket,
      project: root.project_name!,
      spans: [root],
      id: ticket.traceId,
      order,
      metadata: traceMetadata(metadata),
    };
    try {
      const value = await context.run(c, fn);
      root.outputs = captureContent ? content(c.output ?? value) : {};
      return { value, trace: ticket };
    } catch (error) {
      root.error = errorCategory(error);
      throw error;
    } finally {
      root.end_time = Date.now();
      root.extra = { metadata: c.metadata };
      this.enqueue(c);
    }
  }
  private enqueue(c: Context) {
    if (this.closed || this.pending >= 32 || Date.now() < this.cooldown) {
      c.ticket.traceDeliveryStatus = "dropped";
      return;
    }
    this.pending++;
    this.tickets.add(c.ticket);
    this.queue = this.queue
      .then(async () => {
        if (this.closed || Date.now() < this.cooldown) {
          c.ticket.traceDeliveryStatus = "dropped";
          return;
        }
        try {
          for (const span of c.spans) {
            if (this.closed) throw Error();
            await this.client!.createRun(span);
          }
          c.ticket.traceDeliveryStatus = "delivered";
          if (c.synthetic) {
            try {
              c.ticket.traceUrl = await this.client!.getRunUrl({
                runId: c.ticket.traceId,
              });
            } catch {
              /* Link discovery is optional; delivery already succeeded. */
            }
          }
        } catch {
          c.ticket.traceDeliveryStatus = "failed";
          this.cooldown = Date.now() + 60000;
          console.warn(
            "LangSmith trace delivery failed; chatbot behavior is unchanged.",
          );
        }
      })
      .finally(() => {
        this.pending--;
        this.tickets.delete(c.ticket);
      });
  }
  async flush(timeoutMs = 2000) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([
      this.queue,
      new Promise<void>((resolve) => {
        timer = setTimeout(() => {
          this.closed = true;
          for (const ticket of this.tickets)
            if (ticket.traceDeliveryStatus === "queued")
              ticket.traceDeliveryStatus = "dropped";
          this.abort.abort();
          resolve();
        }, timeoutMs);
      }),
    ]);
    if (timer) clearTimeout(timer);
  }
}
let adapter: TracingAdapter | undefined;
export function initializeTracing() {
  adapter ??= new TracingAdapter(tracingConfig());
  // Capture opt-in once, then disable env-driven callbacks process-wide. LangGraph
  // async generators may escape a scoped RunTree suppression context. Only our
  // explicitly constructed SDK runs are allowed to export data in this backend.
  process.env.LANGSMITH_TRACING = "false";
  process.env.LANGCHAIN_TRACING_V2 = "false";
  process.env.LANGCHAIN_TRACING = "false";
  return adapter;
}
export function getTracing() {
  return initializeTracing();
}
export async function flushTracing(timeoutMs = 2000) {
  await adapter?.flush(timeoutMs);
}
// Initialize the process-wide policy before any graph construction or invocation.
export function withoutAutomaticTracing<T>(fn: () => Promise<T>): Promise<T> {
  initializeTracing();
  return fn();
}

export function recordTraceOutput(value: unknown) {
  const c = context.getStore();
  if (c?.captureContent) c.output = value;
}
