import { it, expect, vi, afterEach } from "vitest";
import {
  TracingAdapter,
  traceSpan,
  annotateTrace,
  tracingConfig,
  type TracingConfig,
  type TraceTicket,
} from "../apps/api/src/tracing";
import { plan, groqPlanner } from "../apps/api/src/assistant";
const config: TracingConfig = {
  enabled: true,
  apiKey: "test-key",
  endpoint: "https://api.smith.langchain.com",
  project: "splitzy-dev",
  evalProject: "splitzy-evals",
};
function setup() {
  const payloads: any[] = [];
  const createRun = vi.fn(async (run: any) => {
    payloads.push(structuredClone(run));
  });
  const getRunUrl = vi.fn(
    async ({ runId }: any) => `https://smith.langchain.com/test/${runId}`,
  );
  return {
    adapter: new TracingAdapter(config, { createRun, getRunUrl }),
    payloads,
    createRun,
    getRunUrl,
  };
}
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
it("does no transport work when disabled and preserves the result", async () => {
  const createRun = vi.fn();
  const adapter = new TracingAdapter(
    { ...config, enabled: false },
    { createRun, getRunUrl: vi.fn() },
  );
  const fn = vi.fn(async () => traceSpan("render", () => 42));
  expect((await adapter.turn(false, fn)).value).toBe(42);
  await adapter.flush();
  expect(fn).toHaveBeenCalledOnce();
  expect(createRun).not.toHaveBeenCalled();
});
it("exports only allowlisted metadata for real chat, including errors and nested spans", async () => {
  const { adapter, payloads } = setup();
  const input = {
    name: "PRIVATE-NAME",
    email: "PRIVATE-EMAIL",
    groupId: "PRIVATE-GROUP",
    amount: 777777,
    authorization: "PRIVATE-AUTH",
  };
  await adapter.turn(
    false,
    async () => {
      annotateTrace({ ...input, action: "query", model: "openai/gpt-oss-20b" });
      await traceSpan(
        "interpretation",
        async () => {
          try {
            await traceSpan(
              "groq.attempt",
              async () => {
                annotateTrace({
                  input_tokens: 100,
                  output_tokens: 20,
                  total_tokens: 120,
                });
                throw Object.assign(Error("PRIVATE-EXCEPTION"), {
                  code: "AI_UNAVAILABLE",
                });
              },
              { messages: [{ content: "PRIVATE-PROMPT" }] },
            );
          } catch {
            /* application handles provider failure */
          }
          return traceSpan(
            "render",
            () => ({ answer: "PRIVATE-ANSWER", ...input }),
            input,
          );
        },
        input,
      );
      return input;
    },
    { prompt_version: "group-intent-v3.1", ...input },
    input,
  );
  await adapter.flush();
  const text = JSON.stringify(payloads);
  expect(text).not.toContain("PRIVATE-");
  expect(text).not.toContain("777777");
  expect(payloads).toHaveLength(4);
  expect(
    payloads.every(
      (p) =>
        Object.keys(p.inputs).length === 0 &&
        Object.keys(p.outputs).length === 0,
    ),
  ).toBe(true);
  const llm = payloads.find((p) => p.name === "groq.attempt");
  expect(llm.error).toBe("PROVIDER_UNAVAILABLE");
  expect(llm.usage_metadata).toEqual({
    input_tokens: 100,
    output_tokens: 20,
    total_tokens: 120,
  });
  expect(llm.extra.metadata.ls_provider).toBe("groq");
});
it("records full synthetic content and optional private trace links without scoring uploads", async () => {
  const { adapter, payloads, getRunUrl } = setup();
  const result = await adapter.turn(
    true,
    async () =>
      traceSpan(
        "groq.attempt",
        async () => ({ action: "clarify", question: "SYNTHETIC-ANSWER" }),
        { messages: [{ role: "user", content: "SYNTHETIC-QUESTION" }] },
      ),
    { model: "openai/gpt-oss-20b" },
    { message: "SYNTHETIC-QUESTION", api_key: "NEVER-EXPORT-KEY" },
  );
  await adapter.flush();
  expect(result.trace.traceDeliveryStatus).toBe("delivered");
  expect(result.trace.traceUrl).toContain(result.trace.traceId);
  expect(getRunUrl).toHaveBeenCalledOnce();
  const text = JSON.stringify(payloads);
  expect(text).toContain("SYNTHETIC-QUESTION");
  expect(text).toContain("SYNTHETIC-ANSWER");
  expect(text).not.toContain("NEVER-EXPORT-KEY");
  expect(payloads.every((p) => p.project_name === "splitzy-evals")).toBe(true);
  expect(text).not.toContain("expectedTotal");
});
it("keeps concurrent turn trees separate and preserves parent-child hierarchy", async () => {
  const { adapter, payloads } = setup();
  const results = await Promise.all(
    ["FIRST", "SECOND"].map((text) =>
      adapter.turn(
        true,
        async () =>
          traceSpan("interpretation", async () => {
            await new Promise((r) => setTimeout(r, 5));
            return traceSpan("resolution", () => text);
          }),
        {},
        text,
      ),
    ),
  );
  await adapter.flush();
  for (const result of results) {
    const spans = payloads.filter((p) => p.trace_id === result.trace.traceId);
    expect(spans).toHaveLength(3);
    expect(spans[1].parent_run_id).toBe(spans[0].id);
    expect(spans[2].parent_run_id).toBe(spans[1].id);
    expect(spans[2].dotted_order.startsWith(spans[1].dotted_order + ".")).toBe(
      true,
    );
  }
});
it("tracing failures do not retry application work or reveal transport errors", async () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const createRun = vi.fn(async () => {
    throw Error("PRIVATE-TRANSPORT-ERROR");
  });
  const adapter = new TracingAdapter(config, { createRun, getRunUrl: vi.fn() });
  const fn = vi.fn(async () => 42);
  const result = await adapter.turn(false, fn);
  expect(result.value).toBe(42);
  await adapter.flush();
  expect(result.trace.traceDeliveryStatus).toBe("failed");
  expect(fn).toHaveBeenCalledOnce();
  expect(createRun).toHaveBeenCalledOnce();
  expect(JSON.stringify(warn.mock.calls)).not.toContain("PRIVATE-");
  const next = await adapter.turn(false, fn);
  expect(next.trace.traceDeliveryStatus).toBe("dropped");
});
it("flush is bounded, drops undelivered work and never blocks the application on a hung transport", async () => {
  const adapter = new TracingAdapter(config, {
    createRun: async () => new Promise<void>(() => {}),
    getRunUrl: vi.fn(),
  });
  const result = await adapter.turn(false, async () => 42);
  const started = Date.now();
  await adapter.flush(25);
  expect(Date.now() - started).toBeLessThan(500);
  expect(result.trace.traceDeliveryStatus).toBe("dropped");
  expect((await adapter.turn(false, async () => 43)).value).toBe(43);
});
it("keeps the original application exception and traces only its category", async () => {
  const { adapter, payloads } = setup();
  const error = Error("PRIVATE-APPLICATION-ERROR");
  let ticket: TraceTicket | undefined;
  await expect(
    adapter.turn(
      false,
      async () => {
        throw error;
      },
      {},
      {},
      (t) => {
        ticket = t;
      },
    ),
  ).rejects.toBe(error);
  await adapter.flush();
  expect(ticket?.traceDeliveryStatus).toBe("delivered");
  expect(payloads[0].error).toBe("OPERATION_FAILED");
  expect(JSON.stringify(payloads)).not.toContain("PRIVATE-");
});
it("suppresses automatic LangGraph tracing even with global and legacy tracing enabled", async () => {
  vi.stubEnv("LANGSMITH_TRACING", "true");
  vi.stubEnv("LANGCHAIN_TRACING_V2", "true");
  vi.stubEnv("LANGCHAIN_TRACING", "true");
  vi.stubEnv("LANGSMITH_API_KEY", "test-key");
  const network = vi.fn(async () => new Response("{}"));
  vi.stubGlobal("fetch", network);
  const { adapter, payloads } = setup();
  await adapter.turn(false, () =>
    plan(
      async () => ({ action: "clarify", question: "PRIVATE-REPLY" }),
      [{ role: "user", content: "PRIVATE-PROMPT" }],
    ),
  );
  await adapter.flush();
  expect(network).not.toHaveBeenCalled();
  expect(JSON.stringify(payloads)).not.toContain("PRIVATE-");
  expect(payloads.some((p) => p.name === "interpretation")).toBe(true);
});
it("the real SDK transport exports no raw graph inputs or environment metadata", async () => {
  vi.stubEnv("LANGSMITH_DEBUG", "true");
  vi.stubEnv("LANGCHAIN_REVISION_ID", "PRIVATE-REVISION");
  const bodies: any[] = [];
  const fetcher = vi.fn(async (_url: any, init: any) => {
    bodies.push(JSON.parse(await new Response(init.body).text()));
    return new Response("{}", { status: 200 });
  });
  const adapter = new TracingAdapter(config, undefined, fetcher);
  await adapter.turn(false, async () =>
    traceSpan("render", () => ({ name: "PRIVATE-NAME", amount: 777777 }), {
      token: "PRIVATE-TOKEN",
    }),
  );
  await adapter.flush();
  expect(fetcher).toHaveBeenCalledTimes(2);
  expect(JSON.stringify(bodies)).not.toContain("PRIVATE-");
  expect(
    bodies.every((p) => p.inputs && Object.keys(p.inputs).length === 0),
  ).toBe(true);
});
it.each([401, 403, 500])(
  "SDK failure %s cannot trigger another model call",
  async (status) => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const network = vi.fn(
      async () => new Response("PRIVATE-SERVER-RESPONSE", { status }),
    );
    const adapter = new TracingAdapter(config, undefined, network);
    const planner = vi.fn(async () => ({
      action: "clarify",
      question: "Answer",
    }));
    const result = await adapter.turn(false, () =>
      plan(planner, [{ role: "user", content: "PRIVATE-PROMPT" }]),
    );
    await adapter.flush();
    expect(result.value.action).toBe("clarify");
    expect(planner).toHaveBeenCalledOnce();
    expect(network).toHaveBeenCalledOnce();
    expect(result.trace.traceDeliveryStatus).toBe("failed");
  },
);
it("records native Groq usage and attempt metadata without retaining raw response content", async () => {
  vi.stubEnv("GROQ_API_KEY", "PRIVATE-KEY");
  const provider = vi.fn(
    async () =>
      new Response(
        JSON.stringify({
          usage: { prompt_tokens: 9, completion_tokens: 4, total_tokens: 13 },
          choices: [
            {
              message: {
                content: JSON.stringify({
                  decision: { action: "clarify", question: "PRIVATE-REPLY" },
                }),
              },
            },
          ],
        }),
      ),
  );
  vi.stubGlobal("fetch", provider);
  const { adapter, payloads } = setup();
  await adapter.turn(false, () =>
    plan(groqPlanner()!, [{ role: "user", content: "PRIVATE-PROMPT" }]),
  );
  await adapter.flush();
  const llm = payloads.find((p) => p.name === "groq.attempt");
  expect(llm.extra.metadata.attempt).toBe(1);
  expect(llm.usage_metadata.total_tokens).toBe(13);
  expect(JSON.stringify(payloads)).not.toContain("PRIVATE-");
});
it("missing credentials and invalid endpoint disable tracing with sanitized warnings", () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  expect(tracingConfig({ LANGSMITH_TRACING: "true" }).enabled).toBe(false);
  expect(
    tracingConfig({
      LANGSMITH_TRACING: "true",
      LANGSMITH_API_KEY: "PRIVATE-KEY",
      LANGSMITH_ENDPOINT: "https://PRIVATE-USER:PRIVATE-PASSWORD@example.test/",
    }).enabled,
  ).toBe(false);
  expect(JSON.stringify(warn.mock.calls)).not.toContain("PRIVATE-");
  expect(tracingConfig({}).enabled).toBe(false);
});

it("bounds real SDK requests with cancellation without waiting for telemetry in the application", async () => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  const network = vi.fn(
    async (_url: unknown, init: any) =>
      new Promise<Response>((_resolve, reject) => {
        init.signal.addEventListener(
          "abort",
          () => reject(Error("PRIVATE-TIMEOUT")),
          { once: true },
        );
      }),
  );
  const adapter = new TracingAdapter(config, undefined, network);
  const started = Date.now();
  const result = await adapter.turn(false, async () => 42);
  expect(result.value).toBe(42);
  expect(Date.now() - started).toBeLessThan(500);
  await adapter.flush(25);
  await new Promise((r) => setTimeout(r, 10));
  expect(["dropped", "failed"]).toContain(result.trace.traceDeliveryStatus);
  expect(network).toHaveBeenCalledOnce();
});
it("bounds the queue and drops excess telemetry without dropping application results", async () => {
  const adapter = new TracingAdapter(config, {
    createRun: async () => new Promise<void>(() => {}),
    getRunUrl: vi.fn(),
  });
  const results = await Promise.all(
    Array.from({ length: 40 }, (_, i) => adapter.turn(false, async () => i)),
  );
  expect(results.map((r) => r.value)).toEqual(
    Array.from({ length: 40 }, (_, i) => i),
  );
  expect(
    results.filter((r) => r.trace.traceDeliveryStatus === "dropped"),
  ).toHaveLength(8);
  await adapter.flush(10);
});

it("exports approved development content while keeping secrets filtered", async () => {
  const payloads: any[] = [];
  const adapter = new TracingAdapter(
    { ...config, captureDevelopmentContent: true },
    {
      createRun: async (r) => {
        payloads.push(structuredClone(r));
      },
      getRunUrl: vi.fn(),
    },
  );
  await adapter.turn(
    false,
    async () =>
      traceSpan("render", () => ({ answer: "DEVELOPMENT-ANSWER" }), {
        description: "DEVELOPMENT-EXPENSE",
        api_key: "SECRET-KEY",
      }),
    {},
    { message: "DEVELOPMENT-QUESTION" },
  );
  await adapter.flush();
  expect(JSON.stringify(payloads)).toContain("DEVELOPMENT-QUESTION");
  expect(JSON.stringify(payloads)).toContain("DEVELOPMENT-ANSWER");
  expect(JSON.stringify(payloads)).not.toContain("SECRET-KEY");
  expect(payloads[0].project_name).toBe("splitzy-dev");
});
it("never exports real production content even if the development option is set", async () => {
  vi.stubEnv("NODE_ENV", "production");
  const payloads: any[] = [];
  const adapter = new TracingAdapter(
    { ...config, captureDevelopmentContent: true },
    {
      createRun: async (r) => {
        payloads.push(structuredClone(r));
      },
      getRunUrl: vi.fn(),
    },
  );
  await adapter.turn(
    false,
    async () =>
      traceSpan(
        "render",
        () => "PRIVATE-PRODUCTION-ANSWER",
        "PRIVATE-PRODUCTION-INPUT",
      ),
    {},
    "PRIVATE-PRODUCTION-QUESTION",
  );
  await adapter.flush();
  expect(JSON.stringify(payloads)).not.toContain("PRIVATE-");
  expect(
    tracingConfig({ NODE_ENV: "production", LANGSMITH_TRACE_CONTENT: "true" })
      .captureDevelopmentContent,
  ).toBe(false);
});
