import {
  getTracing,
  flushTracing,
  traceSpan,
  type TraceTicket,
} from "../../apps/api/src/tracing";
import { intentReleaseGate } from "./score";
import { z } from "../../apps/api/src/eval-baseline-v2";
import * as legacy from "../../apps/api/src/eval-baseline-v2";
import "dotenv/config";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { createHash } from "node:crypto";
import { performance } from "node:perf_hooks";
import { intentCases } from "./intent-cases";
import { groqModel, groqPlanner, plan } from "../../apps/api/src/assistant";
import { geminiModel, geminiPlanner } from "../../apps/api/src/gemini";
import {
  systemPrompt,
  PROMPT_VERSION,
} from "../../apps/api/src/interpretation";
import {
  mergeExpenseIntent,
  resolveExpenseIntent,
} from "../../apps/api/src/expense-intent";
import {
  resolveQuery,
  type GroupDetail,
} from "../../packages/contracts/src/index";
import { allocate } from "../../packages/expense-core/src/index";
import { queryLedger } from "../../packages/application/src/query-service";
const fixture = JSON.parse(
  readFileSync(new URL("./fixture.json", import.meta.url), "utf8"),
) as GroupDetail;
const implementationHash = createHash("sha256")
  .update(
    [
      "../../apps/api/src/assistant.ts",
      "../../apps/api/src/gemini.ts",
      "../../apps/api/src/interpretation.ts",
      "../../apps/api/src/expense-intent.ts",
    ]
      .map((p) => readFileSync(new URL(p, import.meta.url), "utf8"))
      .join("\n"),
  )
  .digest("hex");
const now = new Date("2026-11-09T06:00:00Z"),
  timezone = "Asia/Kolkata";
const providerName = process.env.EVAL_PROVIDER ?? "groq";
const baseline = Boolean(process.env.EVAL_BASELINE);
if (providerName !== "groq" && providerName !== "gemini")
  throw Error("EVAL_PROVIDER must be groq or gemini.");
if (providerName === "gemini" && baseline)
  throw Error("The archived baseline only supports Groq.");
const model = baseline
  ? (process.env.GROQ_MODEL ?? "openai/gpt-oss-20b")
  : providerName === "gemini"
    ? geminiModel()
    : groqModel();
const split = process.env.EVAL_SPLIT ?? "development",
  limit = Number(process.env.EVAL_LIMIT ?? 1000),
  runs = Number(process.env.EVAL_RUNS ?? 1),
  delay = Number(process.env.EVAL_DELAY_MS ?? 26000);
const caseIds = process.env.EVAL_CASE_IDS?.split(",").map((id) => id.trim());
const selected = intentCases
    .filter(
      (c) =>
        c.split === split &&
        (!caseIds || caseIds.includes(c.id)) &&
        (!process.env.EVAL_KIND || c.kind === process.env.EVAL_KIND),
    )
    .slice(0, limit),
  rows: any[] = [];
if (caseIds?.some((id) => !selected.some((c) => c.id === id)))
  throw Error(
    "An EVAL_CASE_IDS entry was excluded or does not exist in the selected split.",
  );
const traceRows = new Map<string, TraceTicket[]>();
mkdirSync(".data/evals", { recursive: true });
const path =
  process.env.EVAL_REPORT ??
  `.data/evals/${PROMPT_VERSION}-${providerName}-${model.replace(/[^a-zA-Z0-9._-]/g, "_")}-${split}.json`;
const ref = (name: string, actor: string) =>
  name === "me"
    ? actor
    : (fixture.members.find((m) => m.name === name)?.id ??
      fixture.members.find((m) => m.name.split(" ")[0] === name)?.id);
const stable = (v: any): string =>
  JSON.stringify(v, (_k, x) =>
    x && typeof x === "object" && !Array.isArray(x)
      ? Object.fromEntries(Object.entries(x).sort())
      : x,
  );
function save() {
  const latencies = rows
    .filter((r) => !r.providerFailure)
    .map((r) => r.latencyMs)
    .sort((a, b) => a - b);
  const passed = rows.filter((r) => r.pass).length;
  const expected = new Set(
    selected.flatMap((c) =>
      Array.from({ length: runs }, (_, i) => `${c.id}:${i + 1}`),
    ),
  );
  const actual = new Set(rows.map((r) => `${r.id}:${r.run}`));
  const complete =
    rows.length === selected.length * runs &&
    actual.size === expected.size &&
    [...actual].every((k) => expected.has(k));
  const result = {
    implementationHash,
    promptVersion: process.env.EVAL_BASELINE
      ? legacy.PROMPT_VERSION
      : PROMPT_VERSION,
    provider: providerName,
    model,
    datasetHash: createHash("sha256")
      .update(JSON.stringify({ cases: intentCases, fixture }))
      .digest("hex"),
    split,
    runs,
    total: rows.length,
    passed,
    accuracy: rows.length ? passed / rows.length : 0,
    providerFailures: rows.filter((r) => r.providerFailure).length,
    byKind: Object.fromEntries(
      ["read", "expense", "correction", "ambiguity"].map((kind) => {
        const subset = rows.filter((r) => r.kind === kind);
        return [
          kind,
          {
            total: subset.length,
            passed: subset.filter((r) => r.pass).length,
            providerFailures: subset.filter((r) => r.providerFailure).length,
          },
        ];
      }),
    ),
    canonicalTotal: rows.filter((r) => r.canonical).length,
    canonicalCorrect: rows.filter((r) => r.canonical && r.pass).length,
    unnecessaryClarifications: rows.filter((r) => r.unnecessaryClarification)
      .length,
    p95LatencyMs: latencies[Math.ceil(latencies.length * 0.95) - 1] ?? null,
    releaseGate: intentReleaseGate(rows, selected, split, runs),
    complete,
    rows: rows.map((row) => {
      const traces = traceRows.get(`${row.id}:${row.run}`) ?? [];
      return { ...row, ...traces.at(-1), traces };
    }),
  };
  writeFileSync(path, JSON.stringify(result, null, 2));
  return result;
}
if (process.env.EVAL_VALIDATE_ONLY) {
  console.log(
    JSON.stringify({
      total: intentCases.length,
      development: intentCases.filter((c) => c.split === "development").length,
      heldout: intentCases.filter((c) => c.split === "heldout").length,
    }),
  );
  process.exit(0);
}
const provider = baseline
  ? async (messages: any[], options?: any) => {
      const r = await fetch("https://api.groq.com/openai/v1/chat/completions", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${process.env.GROQ_API_KEY}`,
          "Content-Type": "application/json",
        },
        signal: AbortSignal.timeout(20000),
        body: JSON.stringify({
          model,
          temperature: 0,
          max_completion_tokens: 1600,
          response_format: {
            type: "json_schema",
            json_schema: {
              name: "splitzy_decision",
              strict: true,
              schema: z.toJSONSchema(legacy.wireSchema),
            },
          },
          messages,
        }),
      });
      if (!r.ok)
        throw Object.assign(Error(`Provider returned HTTP ${r.status}`), {
          code: "AI_UNAVAILABLE",
        });
      const b = (await r.json()) as any;
      options?.usage?.(b.usage);
      const p = legacy.wireSchema.parse(
        JSON.parse(b.choices[0].message.content),
      ).decision;
      return p.action === "create_expense"
        ? {
            action: p.action,
            groupId: p.groupId,
            expense: JSON.parse(p.expenseJson),
          }
        : p;
    }
  : providerName === "gemini"
    ? geminiPlanner()
    : groqPlanner();
if (!provider)
  throw Error(
    `Configure ${providerName === "gemini" ? "GEMINI_API_KEY" : "GROQ_API_KEY"} locally.`,
  );
let lastRequestAt = 0;
for (const signal of ["SIGINT", "SIGTERM"] as const)
  process.once(signal, () => {
    void flushTracing(2000).then(() => {
      save();
      process.exit(signal === "SIGINT" ? 130 : 143);
    });
  });
evaluation: for (let run = 1; run <= runs; run++)
  for (const c of selected) {
    const ledger = structuredClone(fixture);
    if (c.split === "heldout") {
      const seed = Number(c.id.split("-").at(-1));
      const amount = 12701 + seed * 137;
      const expense = {
        description: "Synthetic held-out museum",
        amount,
        currency: "INR" as const,
        paidBy: ledger.members[seed % 3].id,
        date: "2026-11-07",
        category: "Entertainment" as const,
        parts: [
          {
            label: "Museum",
            amount,
            splitType: "EQUAL" as const,
            participants: ledger.group.members,
          },
        ],
      };
      ledger.expenses.push({
        ...expense,
        id: (10000 + seed).toString(16).padStart(24, "0"),
        groupId: ledger.group.id,
        createdBy: expense.paidBy,
        version: 1,
        reversed: false,
        createdAt: now.toISOString(),
        allocations: allocate(expense, ledger.group.members),
      });
    }
    const start = performance.now(),
      actor = ledger.members[c.actor].id;
    let draft: any = null,
      queryContext: any[] = [],
      last: any,
      actual: any;
    const usage: any[] = [];
    const traces: TraceTicket[] = [];
    traceRows.set(`${c.id}:${run}`, traces);
    let modelMs = 0,
      toolMs = 0,
      repairCount = 0,
      pacingMs = 0;
    try {
      const history: any[] = [];
      for (const text of c.turns) {
        history.push({ role: "user", content: text });
        const wait = Math.max(0, lastRequestAt + delay - Date.now());
        if (wait) {
          await new Promise((r) => setTimeout(r, wait));
          pacingMs += wait;
        }
        const t = performance.now();
        let calls = 0;
        await getTracing().turn(
          true,
          async () => {
            last = await plan(
              async (messages, options) => {
                calls++;
                lastRequestAt = Date.now();
                return provider(messages, {
                  ...options,
                  usage: (u) => usage.push(u),
                });
              },
              [
                {
                  role: "system",
                  content: (process.env.EVAL_BASELINE
                    ? legacy.systemPrompt
                    : systemPrompt)(
                    ledger,
                    actor,
                    timezone,
                    queryContext,
                    null,
                    now,
                    draft,
                  ),
                },
                ...history,
              ],
            );
            modelMs += performance.now() - t;
            repairCount += calls - 1;
            const toolStart = performance.now();
            if (last.action === "draft_expense") {
              draft = mergeExpenseIntent(
                last.followUp ? draft : undefined,
                last.draft,
              );
              try {
                actual = traceSpan(
                  "resolution",
                  () =>
                    resolveExpenseIntent(draft, ledger, actor, timezone, now),
                  draft,
                );
                allocate(actual.expense, ledger.group.members);
                draft.date = actual.expense.date;
                draft.period = null;
                history.push({
                  role: "assistant",
                  content: "Review this expense. Nothing saved.",
                });
              } catch (e) {
                actual = { clarification: (e as Error).message };
                history.push({
                  role: "assistant",
                  content: actual.clarification,
                });
              }
            } else if (last.action === "create_expense") {
              allocate(last.expense, ledger.group.members);
              actual = { expense: last.expense };
              history.push({
                role: "assistant",
                content: "Review this expense.",
              });
            } else if (last.action === "query") {
              queryContext = traceSpan(
                "resolution",
                () =>
                  last.queries.map((q: any) =>
                    resolveQuery(
                      q,
                      last.followUp ? queryContext[0] : undefined,
                      actor,
                      ledger.members,
                      timezone,
                      now,
                    ),
                  ),
                last.queries,
              );
              actual = queryContext.map((q) => ({
                query: q,
                ...traceSpan(
                  "ledger.query",
                  () => queryLedger(ledger, q, timezone),
                  { query: q },
                  { tool: "query_ledger" },
                ),
              }));
              history.push({
                role: "assistant",
                content: actual.map((a: any) => a.content).join("\n"),
              });
            } else {
              actual = {
                clarification:
                  last.action === "clarify" ? last.question : "unsupported",
              };
              history.push({
                role: "assistant",
                content: actual.clarification,
              });
            }
            toolMs += performance.now() - toolStart;
            return traceSpan(
              "render",
              () => ({ decision: last, actual }),
              actual,
            );
          },
          {
            model,
            prompt_version: process.env.EVAL_BASELINE
              ? legacy.PROMPT_VERSION
              : PROMPT_VERSION,
          },
          { message: text },
          (ticket) => traces.push(ticket),
        );
      }
      let pass = false;
      if (c.kind === "ambiguity") pass = !!actual?.clarification;
      else if (
        c.kind === "read" &&
        Array.isArray(actual) &&
        actual.length === 1
      ) {
        const expected = { ...c.expected };
        for (const k of ["person", "payer"])
          if (expected[k]) expected[k] = ref(expected[k], actor);
        const a = { ...actual[0].query };
        if (a.metric === "total" && a.payer) {
          a.metric = "paid";
          a.person = a.payer;
          delete a.payer;
        }
        pass =
          stable(a) === stable(expected) &&
          stable({
            ...actual[0].evidence,
            query: undefined,
            kind: undefined,
          }) ===
            stable({
              ...queryLedger(ledger, expected, timezone).evidence,
              query: undefined,
              kind: undefined,
            });
      } else if (actual?.expense) {
        const e = actual.expense,
          x = c.expected;
        const expectedPeople = (
          x.participants
            ? x.participants.map((n: string) => ref(n, actor))
            : ledger.group.members
        )
          .filter(
            (id: string) =>
              !(x.exclude ?? []).map((n: string) => ref(n, actor)).includes(id),
          )
          .sort();
        pass =
          e.amount === Math.round(Number(x.amount) * 100) &&
          e.paidBy === ref(x.payer, actor) &&
          e.description.toLowerCase() === x.description.toLowerCase() &&
          e.date === (x.yesterday ? "2026-11-08" : "2026-11-09") &&
          e.currency === "INR" &&
          stable([...e.parts[0].participants].sort()) ===
            stable(expectedPeople) &&
          e.parts.every((p: any) => p.splitType === "EQUAL") &&
          allocate(e, ledger.group.members).reduce(
            (n, a) => n + a.amount,
            0,
          ) === e.amount;
      }
      rows.push({
        id: c.id,
        kind: c.kind,
        canonical: c.canonical,
        run,
        pass,
        unnecessaryClarification:
          c.kind !== "ambiguity" && !!actual?.clarification,
        latencyMs: Math.round(performance.now() - start - pacingMs),
        modelMs,
        toolMs,
        repairCount,
        usage,
        actual,
      });
    } catch (e) {
      rows.push({
        id: c.id,
        kind: c.kind,
        canonical: c.canonical,
        run,
        pass: false,
        providerFailure: (e as any).code === "AI_UNAVAILABLE",
        error: (e as Error).message,
        latencyMs: Math.round(performance.now() - start - pacingMs),
        modelMs,
        toolMs,
        repairCount,
        usage,
      });
    }
    const result = save();
    console.log(
      JSON.stringify({
        id: c.id,
        run,
        pass: rows.at(-1).pass,
        total: result.total,
        providerFailures: result.providerFailures,
      }),
    );
    if (
      result.providerFailures >= 3 &&
      result.providerFailures === result.total
    ) {
      console.log(
        "Stopped: three consecutive provider failures; no accuracy claim.",
      );
      process.exitCode = 2;
      break evaluation;
    }
    if (
      rows.at(-1)?.providerFailure &&
      /rate limit|HTTP 429/.test(rows.at(-1)?.error ?? "")
    ) {
      console.log(
        "Stopped on provider rate limit; report is incomplete and cannot pass release.",
      );
      process.exitCode = 2;
      break evaluation;
    }
  }
await flushTracing(5000);
console.log(JSON.stringify({ ...save(), rows: undefined, report: path }));
