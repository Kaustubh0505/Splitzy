import { it, expect, vi, afterEach } from "vitest";
import { groqPlanner } from "../apps/api/src/assistant";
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
                  action: "clarify",
                  question: "Which group?",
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
