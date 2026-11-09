import { it, expect, vi, afterEach } from "vitest";
import { groqPlanner, plan } from "../apps/api/src/assistant";
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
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
