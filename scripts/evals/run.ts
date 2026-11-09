import { releaseGate } from "./score";
import { createHash } from "node:crypto";
import "dotenv/config";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { performance } from "node:perf_hooks";
import { groqPlanner, plan } from "../../apps/api/src/assistant";
import {
  systemPrompt,
  PROMPT_VERSION,
} from "../../apps/api/src/interpretation";
import {
  resolveQuery,
  type GroupDetail,
} from "../../packages/contracts/src/index";
import { queryLedger } from "../../packages/application/src/query-service";
const cases = JSON.parse(
  readFileSync(new URL("./cases.json", import.meta.url), "utf8"),
);
const ledger = JSON.parse(
  readFileSync(new URL("./fixture.json", import.meta.url), "utf8"),
) as GroupDetail;
const now = new Date("2026-11-09T06:00:00Z"),
  actor = ledger.members[0].id,
  timezone = "Asia/Kolkata";
const split = process.env.EVAL_SPLIT ?? "heldout",
  runs = Number(process.env.EVAL_RUNS ?? 3),
  limit = Number(process.env.EVAL_LIMIT ?? 1000),
  delay = Number(process.env.EVAL_DELAY_MS ?? 18000);
const provider = groqPlanner();
if (!provider) throw Error("Configure GROQ_API_KEY locally first.");
const rows: any[] = [];
mkdirSync(".data/evals", { recursive: true });
const path =
  process.env.EVAL_REPORT ??
  `.data/evals/${PROMPT_VERSION}-${split}-${Date.now()}.json`;
function report() {
  const valid = rows.filter((r) => !r.providerFailure),
    latencies = rows.map((r) => r.latencyMs).sort((a, b) => a - b);
  const output = {
    datasetHash: createHash("sha256")
      .update(JSON.stringify(cases))
      .digest("hex"),
    promptVersion: PROMPT_VERSION,
    model: process.env.GROQ_MODEL ?? "openai/gpt-oss-20b",
    split,
    runs,
    total: rows.length,
    expectedTotal:
      cases
        .filter(
          (c: any, index: number) =>
            c.split === split &&
            (!process.env.EVAL_FAMILY_SAMPLE || index % 4 === 0),
        )
        .slice(0, limit).length * runs,
    passed: rows.filter((r) => r.pass).length,
    accuracy: rows.length ? rows.filter((r) => r.pass).length / rows.length : 0,
    queryPlanAccuracy: valid.length
      ? valid.filter((r) => r.planPass).length / valid.length
      : 0,
    clarificationAccuracy: valid.filter((r) => r.expectedClarification).length
      ? valid.filter((r) => r.expectedClarification && r.pass).length /
        valid.filter((r) => r.expectedClarification).length
      : null,
    providerFailures: rows.filter((r) => r.providerFailure).length,
    p95LatencyMs:
      latencies[Math.max(0, Math.ceil(latencies.length * 0.95) - 1)],
    failureCategories: Object.fromEntries(
      [...new Set(rows.filter((r) => !r.pass).map((r) => r.family))].map(
        (f) => [f, rows.filter((r) => !r.pass && r.family === f).length],
      ),
    ),
    releaseGate: releaseGate(
      rows,
      split,
      runs,
      cases.filter((c: any) => c.split === "heldout").map((c: any) => c.id),
      !!process.env.EVAL_FAMILY_SAMPLE || limit < 40,
    ),
    rows,
  };
  writeFileSync(path, JSON.stringify(output, null, 2));
  return output;
}
for (let run = 1; run <= runs; run++)
  for (const c of cases
    .filter(
      (c: any, index: number) =>
        c.split === split &&
        (!process.env.EVAL_FAMILY_SAMPLE || index % 4 === 0),
    )
    .slice(0, limit)) {
    const start = performance.now();
    let usage: unknown;
    try {
      const decision = await plan(
        (messages, options) =>
          provider(messages, {
            ...options,
            usage: (value) => {
              usage = value;
            },
          }),
        [
          {
            role: "system",
            content: systemPrompt(ledger, actor, timezone, [], null, now),
          },
          { role: "user", content: c.question },
        ],
      );
      let planPass = false,
        pass = false,
        actual: unknown;
      if (!c.expected) {
        planPass = pass = decision.action === "clarify";
      } else if (decision.action === "query") {
        const queries = decision.queries.map((d) =>
          resolveQuery(d, undefined, actor, ledger.members, timezone, now),
        );
        actual = queries;
        planPass =
          queries.length === 1 &&
          JSON.stringify(
            Object.entries({
              ...queries[0],
              ...(queries[0].search
                ? { search: queries[0].search.toLowerCase() }
                : {}),
            }).sort(),
          ) ===
            JSON.stringify(
              Object.entries({
                ...c.expected,
                ...(c.expected.search
                  ? { search: c.expected.search.toLowerCase() }
                  : {}),
              }).sort(),
            );
        const answer =
          queries.length === 1
            ? queryLedger(ledger, queries[0], timezone)
            : null;
        pass =
          planPass &&
          (c.expectedTotal === null ||
            answer?.evidence.total === c.expectedTotal);
      }
      rows.push({
        id: c.id,
        family: c.family,
        run,
        pass,
        planPass,
        expectedClarification: !c.expected,
        actual,
        decision,
        usage,
        latencyMs: Math.round(performance.now() - start),
      });
    } catch (error) {
      rows.push({
        id: c.id,
        family: c.family,
        run,
        pass: false,
        expectedClarification: !c.expected,
        providerFailure: (error as any).code === "AI_UNAVAILABLE",
        error: (error as Error).message,
        latencyMs: Math.round(performance.now() - start),
      });
    }
    const r = report();
    console.log(
      JSON.stringify({
        id: c.id,
        run,
        pass: rows.at(-1).pass,
        passed: r.passed,
        total: r.total,
        providerFailures: r.providerFailures,
      }),
    );
    await new Promise((resolve) => setTimeout(resolve, delay));
  }
const final = report();
console.log(
  JSON.stringify({
    report: path,
    passed: final.passed,
    total: final.total,
    releaseGate: final.releaseGate,
  }),
);
if (split === "heldout" && !final.releaseGate) process.exitCode = 1;
