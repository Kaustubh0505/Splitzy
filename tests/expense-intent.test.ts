import { it, expect } from "vitest";
import { readFileSync } from "node:fs";
import {
  emptyExpenseIntent,
  mergeExpenseIntent,
  resolveExpenseIntent,
} from "../apps/api/src/expense-intent";
import type { GroupDetail } from "../packages/contracts/src/index";
const d = JSON.parse(
  readFileSync("scripts/evals/fixture.json", "utf8"),
) as GroupDetail;
const actor = d.members[0].id,
  now = new Date("2026-11-09T06:00:00Z");
const resolve = (patch: any, base: any = emptyExpenseIntent(), ledger = d) =>
  resolveExpenseIntent(
    mergeExpenseIntent(base, { ...emptyExpenseIntent(), ...patch }),
    ledger,
    actor,
    "Asia/Kolkata",
    now,
  );
it.each(["500", "0.01", "500.01", "9999.99"])(
  "defaults payer, active participants, description and local date for %s",
  (amount) => {
    const r = resolve({ amount });
    expect(r.expense.paidBy).toBe(actor);
    expect(r.expense.description).toBe("Shared expense");
    expect(r.expense.date).toBe("2026-11-09");
    expect(r.expense.parts[0].participants).toEqual(d.group.members);
    expect(r.expense.amount).toBe(Math.round(Number(amount) * 100));
  },
);
it("uses every authenticated actor rather than hardcoding a member", () => {
  for (const id of d.group.members)
    expect(
      resolveExpenseIntent(
        { ...emptyExpenseIntent(), amount: "500" },
        d,
        id,
        "Asia/Kolkata",
        now,
      ).expense.paidBy,
    ).toBe(id);
});
it("keeps payer independent of participant exclusions", () => {
  const r = resolve({
    amount: "500",
    payer: "Rahul Sharma",
    exclude: ["Rahul Sharma"],
  });
  expect(r.expense.paidBy).toBe(d.members[1].id);
  expect(r.expense.parts[0].participants).not.toContain(d.members[1].id);
});
it("preserves unchanged values through corrections", () => {
  const base = {
    ...emptyExpenseIntent(),
    amount: "500",
    payer: "Rahul Sharma",
    description: "Dinner",
    period: "yesterday" as const,
  };
  const r = resolve({ amount: "600" }, base);
  expect(r.expense.amount).toBe(60000);
  expect(r.expense.description).toBe("Dinner");
  expect(r.expense.date).toBe("2026-11-08");
  expect(r.expense.paidBy).toBe(d.members[1].id);
});
it("rejects ambiguous or unknown identities instead of guessing", () => {
  expect(() => resolve({ amount: "500", payer: "Rahul" })).toThrow(
    "Which Rahul",
  );
  expect(() => resolve({ amount: "500", payer: "Rahl" })).toThrow("Who is");
});
it("asks only for missing amount and exact shares", () => {
  expect(() => resolve({})).toThrow("How much");
  expect(() => resolve({ amount: "500", splitType: "EXACT" })).toThrow(
    "exact amount",
  );
});
it("supports explicit subsets, exact and multiple items", () => {
  const r = resolve({
    amount: "500",
    parts: [
      {
        label: "Food",
        amount: "200",
        splitType: "EXACT",
        participants: ["me", "Rahul Sharma"],
        exact: [
          { person: "me", amount: "50" },
          { person: "Rahul Sharma", amount: "150" },
        ],
      },
      {
        label: "Taxi",
        amount: "300",
        splitType: "EQUAL",
        participants: ["me", "Amit"],
        exact: null,
      },
    ],
  });
  expect(r.expense.parts[0].exact?.[actor]).toBe(5000);
  expect(r.expense.parts).toHaveLength(2);
});
it.each(["0", "-1", "1.001", "NaN"])("rejects invalid amount %s", (amount) =>
  expect(() => resolve({ amount })).toThrow(),
);
it("explicit dates replace relative dates", () =>
  expect(
    resolve(
      { date: "2026-11-01" },
      { ...emptyExpenseIntent(), amount: "500", period: "yesterday" },
    ).expense.date,
  ).toBe("2026-11-01"));
it("accumulates exclusions and lets explicit selections reset them", () => {
  const first = mergeExpenseIntent(undefined, {
    ...emptyExpenseIntent(),
    amount: "500",
    exclude: ["me"],
  });
  const second = mergeExpenseIntent(first, {
    ...emptyExpenseIntent(),
    exclude: ["Amit"],
  });
  expect(second.exclude).toEqual(["me", "Amit"]);
  const selected = mergeExpenseIntent(second, {
    ...emptyExpenseIntent(),
    participants: ["me", "Amit"],
  });
  expect(selected.exclude).toBeNull();
  expect(
    mergeExpenseIntent(second, { ...emptyExpenseIntent(), exclude: [] })
      .exclude,
  ).toEqual([]);
});
