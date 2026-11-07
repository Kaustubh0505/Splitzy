import {
  expenseSchema,
  type ExpenseInput,
  type Allocation,
  type Transfer,
} from "@splitzy/contracts";
export function allocate(
  input: ExpenseInput,
  activeMembers: string[],
): Allocation[] {
  const e = expenseSchema.parse(input);
  const members = new Set(activeMembers);
  if (!members.has(e.paidBy))
    throw new Error("Payer must be an active group member.");
  if (e.parts.reduce((s, p) => s + p.amount, 0) !== e.amount)
    throw new Error("Split parts must add up to the expense total.");
  const totals = new Map<string, number>();
  for (const part of e.parts) {
    const people = [...part.participants].sort();
    if (new Set(people).size !== people.length)
      throw new Error("A participant appears more than once.");
    if (people.some((p) => !members.has(p)))
      throw new Error("Participants must be active group members.");
    if (part.splitType === "EXACT") {
      const exact = part.exact ?? {};
      if (
        Object.keys(exact).length !== people.length ||
        Object.keys(exact).some((p) => !people.includes(p)) ||
        people.some((p) => !Number.isSafeInteger(exact[p]) || exact[p] < 0) ||
        people.reduce((s, p) => s + exact[p], 0) !== part.amount
      )
        throw new Error(
          "Exact shares must match participants and add up to the part amount.",
        );
      for (const p of people) totals.set(p, (totals.get(p) ?? 0) + exact[p]);
    } else {
      const base = Math.floor(part.amount / people.length),
        remainder = part.amount % people.length;
      people.forEach((p, i) =>
        totals.set(p, (totals.get(p) ?? 0) + base + (i < remainder ? 1 : 0)),
      );
    }
  }
  return [...totals].map(([userId, amount]) => ({ userId, amount }));
}
export function balances(
  memberIds: string[],
  expenses: {
    paidBy: string;
    amount: number;
    allocations: Allocation[];
    reversed: boolean;
  }[],
  settlements: {
    from: string;
    to: string;
    amount: number;
    reversed: boolean;
  }[],
): Record<string, number> {
  const result: Record<string, number> = Object.fromEntries(
    memberIds.map((id) => [id, 0]),
  );
  const add = (id: string, n: number) => {
    result[id] = (result[id] ?? 0) + n;
  };
  for (const e of expenses)
    if (!e.reversed) {
      add(e.paidBy, e.amount);
      for (const a of e.allocations) add(a.userId, -a.amount);
    }
  for (const s of settlements)
    if (!s.reversed) {
      add(s.from, s.amount);
      add(s.to, -s.amount);
    }
  return result;
}
export function simplify(net: Record<string, number>): Transfer[] {
  if (
    Object.values(net).some((v) => !Number.isSafeInteger(v)) ||
    Object.values(net).reduce((s, n) => s + n, 0) !== 0
  )
    throw new Error("Balances must be safe integers and sum to zero.");
  const ordered = Object.entries(net).sort(([a], [b]) => a.localeCompare(b));
  const debt = ordered
      .filter(([, v]) => v < 0)
      .map(([id, v]) => ({ id, amount: -v })),
    credit = ordered
      .filter(([, v]) => v > 0)
      .map(([id, amount]) => ({ id, amount }));
  const result: Transfer[] = [];
  let i = 0,
    j = 0;
  while (i < debt.length && j < credit.length) {
    const amount = Math.min(debt[i].amount, credit[j].amount);
    result.push({ from: debt[i].id, to: credit[j].id, amount });
    debt[i].amount -= amount;
    credit[j].amount -= amount;
    if (!debt[i].amount) i++;
    if (!credit[j].amount) j++;
  }
  return result;
}
