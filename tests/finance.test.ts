import { describe, it, expect } from "vitest";
import {
  allocate,
  balances,
  simplify,
} from "../packages/expense-core/src/index";
import { paise, type ExpenseInput } from "../packages/contracts/src/index";
const ids = [
  "000000000000000000000001",
  "000000000000000000000002",
  "000000000000000000000003",
];
const expense = (amount = 100): ExpenseInput => ({
  description: "Dinner",
  amount,
  currency: "INR",
  paidBy: ids[0],
  date: "2026-11-07",
  category: "Food",
  parts: [{ label: "Dinner", amount, splitType: "EQUAL", participants: ids }],
});
describe("financial invariants", () => {
  it("allocates every remainder paisa deterministically", () => {
    expect(allocate(expense(), ids)).toEqual([
      { userId: ids[0], amount: 34 },
      { userId: ids[1], amount: 33 },
      { userId: ids[2], amount: 33 },
    ]);
    const e = expense();
    e.parts[0].participants = [...ids].reverse();
    expect(allocate(e, ids)).toEqual(allocate(expense(), ids));
  });
  it("supports separate food and drinks participants", () => {
    const e = expense(360000);
    e.parts = [
      { label: "Food", amount: 270000, splitType: "EQUAL", participants: ids },
      {
        label: "Drinks",
        amount: 90000,
        splitType: "EQUAL",
        participants: ids.slice(0, 2),
      },
    ];
    expect(allocate(e, ids).map((a) => a.amount)).toEqual([
      135000, 135000, 90000,
    ]);
  });
  it("supports exact amounts including zero shares", () => {
    const e = expense();
    e.parts[0] = {
      ...e.parts[0],
      splitType: "EXACT",
      exact: { [ids[0]]: 0, [ids[1]]: 40, [ids[2]]: 60 },
    };
    expect(allocate(e, ids).map((a) => a.amount)).toEqual([0, 40, 60]);
  });
  it.each([
    "duplicate",
    "outsider",
    "sum",
    "exact",
    "date",
    "negative",
  ] as const)("rejects invalid %s input", (kind) => {
    const e = expense();
    if (kind === "duplicate") e.parts[0].participants = [ids[0], ids[0]];
    if (kind === "outsider")
      e.parts[0].participants = ["000000000000000000000009"];
    if (kind === "sum") e.parts[0].amount = 99;
    if (kind === "exact") {
      e.parts[0].splitType = "EXACT";
      e.parts[0].exact = { [ids[0]]: 100 };
    }
    if (kind === "date") e.date = "2026-02-31";
    if (kind === "negative") e.amount = -1;
    expect(() => allocate(e, ids)).toThrow();
  });
  it("preserves conservation across many amounts and participant counts", () => {
    for (let count = 1; count <= 20; count++) {
      const members = Array.from({ length: count }, (_, i) =>
        (i + 1).toString(16).padStart(24, "0"),
      );
      for (const amount of [1, 7, 99, 100, 99999999, 1000000000]) {
        const e = expense(amount);
        e.paidBy = members[0];
        e.parts[0].participants = members;
        const allocations = allocate(e, members);
        expect(allocations.reduce((s, a) => s + a.amount, 0)).toBe(amount);
        const net = balances(
          members,
          [{ ...e, allocations, reversed: false }],
          [],
        );
        expect(Object.values(net).reduce((s, v) => s + v, 0)).toBe(0);
        const tx = simplify(net);
        for (const t of tx) {
          net[t.from] += t.amount;
          net[t.to] -= t.amount;
        }
        expect(Object.values(net).every((n) => n === 0)).toBe(true);
      }
    }
  });
  it("excludes reversed records and applies recorded payments", () => {
    const e = expense(300);
    const allocations = allocate(e, ids);
    expect(balances(ids, [{ ...e, allocations, reversed: true }], [])).toEqual(
      Object.fromEntries(ids.map((i) => [i, 0])),
    );
    expect(
      balances(
        ids,
        [{ ...e, allocations, reversed: false }],
        [{ from: ids[1], to: ids[0], amount: 100, reversed: false }],
      ),
    ).toEqual({ [ids[0]]: 100, [ids[1]]: 0, [ids[2]]: -100 });
  });
  it("parses decimal text without floating-point multiplication", () => {
    expect(paise("0.29")).toBe(29);
    expect(paise("100.1")).toBe(10010);
    expect(() => paise("1.005")).toThrow();
    expect(() => paise("1e3")).toThrow();
  });
});
