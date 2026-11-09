import { it, expect } from "vitest";
import { intentCases } from "../scripts/evals/intent-cases";
import { intentReleaseGate } from "../scripts/evals/score";
it("has 120 development and 60 held-out scenarios with required coverage", () => {
  expect(intentCases.filter((c) => c.split === "development")).toHaveLength(
    120,
  );
  const cases = intentCases.filter((c) => c.split === "heldout");
  expect(cases).toHaveLength(60);
  expect(new Set(intentCases.map((c) => c.id)).size).toBe(180);
  for (const [kind, n] of Object.entries({
    read: 20,
    expense: 20,
    correction: 10,
    ambiguity: 10,
  }))
    expect(cases.filter((c) => c.kind === kind)).toHaveLength(n);
});
it("cannot pass with missing, duplicate, wrong-split or failed canonical runs", () => {
  const cases = intentCases.filter((c) => c.split === "heldout");
  const rows = cases.flatMap((c) =>
    [1, 2, 3].map((run) => ({ id: c.id, run, pass: true })),
  );
  expect(intentReleaseGate(rows, cases, "heldout", 3)).toBe(true);
  expect(intentReleaseGate(rows.slice(1), cases, "heldout", 3)).toBe(false);
  expect(
    intentReleaseGate([...rows.slice(1), rows[1]], cases, "heldout", 3),
  ).toBe(false);
  expect(intentReleaseGate(rows, cases, "development", 3)).toBe(false);
  expect(
    intentReleaseGate(
      rows.map((r) =>
        r.id === cases.find((c) => c.canonical)!.id ? { ...r, pass: false } : r,
      ),
      cases,
      "heldout",
      3,
    ),
  ).toBe(false);
});
