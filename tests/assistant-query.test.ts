import { releaseGate } from "../scripts/evals/score";
import { it, expect, describe } from "vitest";
import fixture from "../scripts/evals/fixture.json";
import cases from "../scripts/evals/cases.json";
import { queryLedger } from "../packages/application/src/query-service";
import {
  dateRange,
  resolveQuery,
  draftSchema,
  mergeDraft,
  type GroupDetail,
  type ReadQuery,
} from "../packages/contracts/src/index";
const ledger = fixture as unknown as GroupDetail,
  actor = ledger.members[0].id,
  now = new Date("2026-11-09T06:00:00Z");
const draft = (extra: any) =>
  draftSchema.parse(
    Object.fromEntries(
      Object.keys(draftSchema.shape).map((key) => [
        key,
        key === "clear" ? [] : (extra[key] ?? null),
      ]),
    ),
  );
describe("synthetic gold query results", () => {
  for (const c of cases.filter((c) => c.expected))
    it(c.id, () => {
      const result = queryLedger(
        ledger,
        c.expected as ReadQuery,
        "Asia/Kolkata",
      );
      if (c.expectedTotal !== null)
        expect(result.evidence.total).toBe(c.expectedTotal);
      expect(result.content).toContain("Goa Trip");
    });
});
it("keeps families out of both development and heldout", () => {
  expect(cases).toHaveLength(120);
  expect(cases.filter((c) => c.split === "development")).toHaveLength(80);
  for (const c of cases)
    expect(
      new Set(cases.filter((x) => x.family === c.family).map((x) => x.split))
        .size,
    ).toBe(1);
});
it("resolves dates using local timezone and calendar boundaries", () => {
  expect(dateRange("last_week", "Asia/Kolkata", now)).toEqual({
    from: "2026-11-02",
    to: "2026-11-08",
  });
  expect(dateRange("last_7_days", "Asia/Kolkata", now)).toEqual({
    from: "2026-11-03",
    to: "2026-11-09",
  });
  expect(
    dateRange("today", "Asia/Kolkata", new Date("2026-11-08T20:00:00Z")),
  ).toEqual({ from: "2026-11-09", to: "2026-11-09" });
  expect(
    dateRange("last_month", "invalid", new Date("2026-01-01T00:00:00Z")),
  ).toEqual({ from: "2025-12-01", to: "2025-12-31" });
});
it("clarifies duplicate member names without guessing", () => {
  expect(() =>
    resolveQuery(
      draft({ metric: "paid", person: "Rahul" }),
      undefined,
      actor,
      ledger.members,
      "UTC",
      now,
    ),
  ).toThrow("Which Rahul");
  expect(
    resolveQuery(
      draft({ metric: "paid", person: "Rahul Sharma" }),
      undefined,
      actor,
      ledger.members,
      "UTC",
      now,
    ).person,
  ).toBe(ledger.members[1].id);
});
it("inherits resolved dates during follow-ups and supports clearing", () => {
  const previous: ReadQuery = {
    metric: "list",
    from: "2026-11-02",
    to: "2026-11-08",
  };
  expect(
    resolveQuery(
      draft({ category: "Food" }),
      previous,
      actor,
      ledger.members,
      "UTC",
      now,
    ),
  ).toEqual({ ...previous, category: "Food" });
  expect(
    resolveQuery(
      draft({ period: "yesterday" }),
      previous,
      actor,
      ledger.members,
      "UTC",
      now,
    ).from,
  ).toBe("2026-11-08");
  expect(
    resolveQuery(
      { ...draft({}), clear: ["period"] },
      previous,
      actor,
      ledger.members,
      "UTC",
      now,
    ),
  ).toEqual({ metric: "list" });
});
it("rejects historical balances and unsupported grouping instead of ignoring filters", () => {
  expect(() =>
    queryLedger(
      ledger,
      { metric: "balance", person: actor, from: "2026-01-01" },
      "UTC",
    ),
  ).toThrow("Historical");
  expect(() =>
    queryLedger(ledger, { metric: "total", groupBy: "payer" }, "UTC"),
  ).toThrow("Grouping");
});
it("totals all matches before truncating and keeps ties", () => {
  const d = structuredClone(ledger);
  d.expenses = Array.from({ length: 50 }, (_, i) => ({
    ...d.expenses[0],
    id: String(i),
    amount: 100,
    paidBy: i % 2 ? actor : ledger.members[1].id,
  }));
  const answer = queryLedger(d, { metric: "ranking", groupBy: "payer" }, "UTC");
  expect(answer.evidence.total).toBe(5000);
  expect(answer.evidence.rows).toHaveLength(30);
  expect(answer.evidence.matchingCount).toBe(50);
  expect(answer.evidence.truncated).toBe(true);
  expect(answer.evidence.values?.map((v) => v.amount)).toEqual([2500, 2500]);
});
it("distinguishes recorded payments, shares and net balances", () => {
  expect(
    queryLedger(ledger, { metric: "payments", person: actor }, "UTC").evidence
      .total,
  ).toBe(10000);
  expect(
    queryLedger(ledger, { metric: "share", person: actor }, "UTC").evidence
      .total,
  ).toBe(215000);
  expect(
    queryLedger(ledger, { metric: "balance", person: actor }, "UTC").evidence
      .total,
  ).toBe(-95000);
});
it("re-queries changed data and returns zero for empty groups", () => {
  const d = structuredClone(ledger);
  d.expenses = [];
  d.settlements = [];
  expect(queryLedger(d, { metric: "total" }, "UTC").evidence.total).toBe(0);
  expect(queryLedger(ledger, { metric: "total" }, "UTC").evidence.total).toBe(
    450000,
  );
});

it("persists and resolves ambiguous follow-up slots without a previous query", () => {
  const pending = draft({ metric: "paid", person: "Rahul" });
  const clarified = draft({ ...pending, person: "Rahul Sharma" });
  const q = resolveQuery(
    clarified,
    undefined,
    actor,
    ledger.members,
    "UTC",
    now,
  );
  expect(q).toEqual({ metric: "paid", person: ledger.members[1].id });
});

it("returns exact outgoing settlement suggestions including recorded repayments", () => {
  expect(
    queryLedger(ledger, { metric: "settlements", person: actor }, "UTC")
      .evidence.transfers,
  ).toEqual([
    { from: actor, to: ledger.members[2].id, amount: 80000 },
    { from: actor, to: ledger.members[3].id, amount: 15000 },
  ]);
});

it("clears an unresolved historical date slot instead of reapplying it", () => {
  const pending = draft({
    metric: "balance",
    person: "me",
    period: "last_month",
  });
  const patch = { ...draft({}), clear: ["period"] as ["period"] };
  const q = resolveQuery(
    mergeDraft(pending, patch),
    undefined,
    actor,
    ledger.members,
    "UTC",
    now,
  );
  expect(q).toEqual({ metric: "balance", person: actor });
});

it("never passes the release gate with subsets, duplicated cases or fewer than three runs", () => {
  const ids = Array.from({ length: 40 }, (_, i) => String(i));
  const rows = ids.flatMap((id) =>
    [1, 2, 3].map((run) => ({ id, run, pass: true })),
  );
  expect(releaseGate(rows, "heldout", 3, ids, false)).toBe(true);
  expect(releaseGate(rows, "heldout", 3, ids, true)).toBe(false);
  expect(releaseGate(rows, "heldout", 1, ids, false)).toBe(false);
  expect(releaseGate(Array(120).fill(rows[0]), "heldout", 3, ids, false)).toBe(
    false,
  );
  rows.slice(0, 7).forEach((r) => (r.pass = false));
  expect(releaseGate(rows, "heldout", 3, ids, false)).toBe(false);
});
