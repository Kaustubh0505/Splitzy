import { it, expect, vi, afterEach } from "vitest";
import { groqPlanner, plan } from "../apps/api/src/assistant";
import { geminiPlanner } from "../apps/api/src/gemini";
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it("sends Gemini the conversation and a structured schema, then repairs invalid output once", async () => {
  vi.stubEnv("GEMINI_API_KEY", "synthetic-key");
  const decision = { action: "clarify", question: "Which member?" };
  const fetcher = vi.fn(async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    expect(body.contents).toEqual([
      { role: "model", parts: [{ text: "What did you spend?" }] },
      { role: "user", parts: [{ text: "What about Rahul?" }] },
    ]);
    expect(body.generationConfig.responseMimeType).toBe("application/json");
    expect(
      body.generationConfig.responseJsonSchema.properties.decision.anyOf,
    ).toHaveLength(3);
    const isRepair = body.systemInstruction.parts.length === 2;
    if (isRepair)
      expect(body.systemInstruction.parts[1].text).toContain("invalid");
    return Response.json({
      candidates: [
        {
          finishReason: "STOP",
          content: {
            parts: [
              { text: "Ignored thought", thought: true },
              {
                text: JSON.stringify({
                  decision: isRepair ? decision : { action: "bad" },
                }),
              },
            ],
          },
        },
      ],
    });
  });
  vi.stubGlobal("fetch", fetcher);
  expect(
    await plan(geminiPlanner()!, [
      { role: "system", content: "Synthetic group context" },
      { role: "assistant", content: "What did you spend?" },
      { role: "user", content: "What about Rahul?" },
    ]),
  ).toEqual(decision);
  expect(fetcher).toHaveBeenCalledTimes(2);
});

it.each([403, 429])(
  "does not retry Gemini HTTP %s or surface the raw error",
  async (status) => {
    vi.stubEnv("GEMINI_API_KEY", "synthetic-key");
    const fetcher = vi.fn(
      async () => new Response("raw private error", { status }),
    );
    vi.stubGlobal("fetch", fetcher);
    await expect(plan(geminiPlanner()!, [])).rejects.toMatchObject({
      code: "AI_UNAVAILABLE",
      providerStatus: status,
      message:
        status === 429
          ? "Gemini rate limit reached. Try again later."
          : "Gemini denied access. Check GEMINI_API_KEY and project permissions.",
    });
    expect(fetcher).toHaveBeenCalledTimes(1);
  },
);

it("recovers from one transient Gemini server error", async () => {
  vi.stubEnv("GEMINI_API_KEY", "synthetic-key");
  const decision = { action: "clarify", question: "Which member?" };
  const fetcher = vi
    .fn()
    .mockResolvedValueOnce(new Response("private detail", { status: 503 }))
    .mockResolvedValueOnce(
      Response.json({
        candidates: [
          {
            finishReason: "STOP",
            content: { parts: [{ text: JSON.stringify({ decision }) }] },
          },
        ],
      }),
    );
  vi.stubGlobal("fetch", fetcher);
  await expect(
    plan(geminiPlanner()!, [{ role: "user", content: "Which one?" }]),
  ).resolves.toEqual(decision);
  expect(fetcher).toHaveBeenCalledTimes(2);
});

it("reports a Gemini request timeout without retrying or leaking transport details", async () => {
  vi.stubEnv("GEMINI_API_KEY", "synthetic-key");
  const fetcher = vi.fn(async () => {
    throw new DOMException("private timeout detail", "TimeoutError");
  });
  vi.stubGlobal("fetch", fetcher);
  await expect(plan(geminiPlanner()!, [])).rejects.toMatchObject({
    code: "AI_UNAVAILABLE",
    providerStatus: 504,
    message: "Gemini took too long to reply. Try again in a moment.",
  });
  expect(fetcher).toHaveBeenCalledTimes(1);
});

it("does not use the Groq key as a Gemini credential", () => {
  vi.stubEnv("GROQ_API_KEY", "synthetic-key");
  vi.stubEnv("GEMINI_API_KEY", "");
  expect(geminiPlanner()).toBeUndefined();
});
it("migrates the unavailable legacy default to the verified model", async () => {
  vi.stubEnv("GROQ_API_KEY", "synthetic-key");
  vi.stubEnv("GROQ_MODEL", "llama-3.3-70b-versatile");
  const fetcher = vi.fn(
    async (_url: unknown, _options: any) =>
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  decision: { action: "clarify", question: "Which group?" },
                }),
              },
            },
          ],
        }),
      ),
  );
  vi.stubGlobal("fetch", fetcher);
  await groqPlanner()!([]);
  expect(JSON.parse(fetcher.mock.calls[0][1].body).model).toBe(
    "openai/gpt-oss-20b",
  );
});
it.each([
  [401, "API key"],
  [404, "model is unavailable"],
  [429, "rate limit"],
])("reports a safe actionable provider error for %s", async (status, text) => {
  vi.stubEnv("GROQ_API_KEY", "synthetic-key");
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response("private provider detail", { status })),
  );
  await expect(groqPlanner()!([])).rejects.toThrow(text);
});

it("repairs a schema failure once and shares the original deadline", async () => {
  const planner = vi
    .fn()
    .mockResolvedValueOnce({ action: "bad" })
    .mockResolvedValueOnce({ action: "clarify", question: "Which member?" });
  expect((await plan(planner, [])).action).toBe("clarify");
  expect(planner).toHaveBeenCalledTimes(2);
  expect(planner.mock.calls[0][1].deadline).toBe(
    planner.mock.calls[1][1].deadline,
  );
});
it("does not retry provider authorization or rate failures", async () => {
  vi.stubEnv("GROQ_API_KEY", "test-key");
  const fetcher = vi.fn(async () => new Response("private", { status: 429 }));
  vi.stubGlobal("fetch", fetcher);
  await expect(plan(groqPlanner()!, [])).rejects.toThrow("rate limit");
  expect(fetcher).toHaveBeenCalledTimes(1);
});

it("repairs a semantic validation error with its specific reason", async () => {
  const planner = vi.fn(
    async (_messages: { role: string; content: string }[]) => ({
      action: "clarify",
      question: "Review",
    }),
  );
  let validations = 0;
  await plan(planner, [], () => {
    if (validations++ === 0) throw Error("Use a payer filter for total");
  });
  expect(planner).toHaveBeenCalledTimes(2);
  expect(planner.mock.calls[1][0].at(-1)?.content).toContain(
    "Use a payer filter for total",
  );
});

it("repairs provider JSON-generation failures without exposing rejected content", async () => {
  vi.stubEnv("GROQ_API_KEY", "synthetic-key");
  const fetcher = vi
    .fn()
    .mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          error: {
            code: "json_validate_failed",
            failed_generation: "PRIVATE-REJECTED",
          },
        }),
        { status: 400 },
      ),
    )
    .mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  decision: {
                    action: "clarify",
                    question: "Use the review button.",
                  },
                }),
              },
            },
          ],
        }),
      ),
    );
  vi.stubGlobal("fetch", fetcher);
  expect((await plan(groqPlanner()!, [])).action).toBe("clarify");
  expect(fetcher).toHaveBeenCalledTimes(2);
  expect(fetcher.mock.calls[1][1].body).not.toContain("PRIVATE-REJECTED");
});
