import {
  type GroupDetail,
  type ReadQuery,
  type AnswerEvidence,
  querySchema,
} from "@splitzy/contracts";
import { balances, simplify } from "@splitzy/expense-core";
export function queryLedger(
  d: GroupDetail,
  input: ReadQuery,
  timezone: string,
  presentation?: "whatsapp",
): { content: string; evidence: AnswerEvidence } {
  const q = querySchema.parse(input);
  const personal = [
    "paid",
    "share",
    "balance",
    "settlements",
    "payments",
  ].includes(q.metric);
  const person = d.members.find((m) => m.id === q.person);
  const name = (uid: string) =>
    d.members.find((m) => m.id === uid)?.name ?? "Former member";
  if (personal && !person) throw Error("Choose a member of this group.");
  if (q.from && q.to && q.from > q.to)
    throw Error("The start date must precede the end date.");
  if ((q.amount === undefined) !== (q.amountOp === undefined))
    throw Error("Specify both an amount and its comparison.");
  if (
    (q.metric === "balance" || q.metric === "settlements") &&
    [
      q.from,
      q.to,
      q.category,
      q.search,
      q.payer,
      q.participant,
      q.amount,
      q.groupBy,
    ].some((v) => v !== undefined)
  )
    throw Error(
      "Only current unfiltered net balances and settlement suggestions are supported. Historical net balances are not available.",
    );
  if (
    q.metric === "payments" &&
    [q.category, q.search, q.payer, q.participant, q.amount, q.groupBy].some(
      (v) => v !== undefined,
    )
  )
    throw Error(
      "Recorded payments support only a member and dates. They are separate from expense spending.",
    );
  if (q.groupBy && !["breakdown", "ranking"].includes(q.metric))
    throw Error("Grouping is supported only for breakdowns and rankings.");
  if (q.person && !personal)
    throw Error("Use a payer or participant filter for expense questions.");
  const compare = (n: number) =>
    q.amount === undefined
      ? true
      : q.amountOp === "gt"
        ? n > q.amount
        : q.amountOp === "gte"
          ? n >= q.amount
          : q.amountOp === "lt"
            ? n < q.amount
            : q.amountOp === "lte"
              ? n <= q.amount
              : n === q.amount;
  const all = d.expenses.filter(
    (e) =>
      !e.reversed &&
      (!q.from || e.date >= q.from) &&
      (!q.to || e.date <= q.to) &&
      (!q.payer || e.paidBy === q.payer) &&
      (!q.participant ||
        e.allocations.some((a) => a.userId === q.participant)) &&
      (!q.category || e.category === q.category) &&
      (!q.search ||
        e.description.toLowerCase().includes(q.search.toLowerCase())) &&
      compare(e.amount),
  );
  const matched = all
    .filter((e) =>
      q.metric === "paid"
        ? e.paidBy === q.person
        : q.metric === "share"
          ? e.allocations.some((a) => a.userId === q.person)
          : true,
    )
    .sort((a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id));
  let total = matched.reduce(
    (sum, e) =>
      sum +
      (q.metric === "share"
        ? (e.allocations.find((a) => a.userId === q.person)?.amount ?? 0)
        : e.amount),
    0,
  );
  const evidence: AnswerEvidence = {
    kind: q.metric,
    query: q,
    timezone,
    groupId: d.group.id,
    matchingCount: matched.length,
    total,
    rows: matched.slice(0, 30).map(({ id, date, description, amount }) => ({
      id,
      date,
      description,
      amount,
    })),
    expenseIds: matched.slice(0, 30).map((e) => e.id),
    truncated: matched.length > 30,
  };
  const rupees = (n: number) =>
    new Intl.NumberFormat("en-IN", {
      style: "currency",
      currency: "INR",
      minimumFractionDigits: 2,
    }).format(n / 100);
  const scope = [
    d.group.name,
    q.category,
    q.payer ? `paid by ${name(q.payer)}` : null,
    q.participant ? `shared by ${name(q.participant)}` : null,
    q.search ? `description contains “${q.search}”` : null,
    q.from || q.to
      ? `${q.from ?? "beginning"}–${q.to ?? "present"} (${timezone})`
      : "all dates",
    q.amount !== undefined ? `amount ${q.amountOp} ${rupees(q.amount)}` : null,
  ]
    .filter(Boolean)
    .join(" · ");
  if (q.metric === "list" && presentation === "whatsapp") {
    const shares = new Map<string, number>();
    for (const expense of matched) {
      for (const { userId, amount } of expense.allocations) {
        shares.set(userId, (shares.get(userId) ?? 0) + amount);
      }
    }
    const rows = matched
      .slice(0, 30)
      .map(
        (expense) =>
          `• ${expense.description} · ${rupees(expense.amount)}\n  ${expense.date} · Paid by ${name(expense.paidBy)}`,
      );
    const shareLines = [...shares].map(
      ([userId, amount]) => `• ${name(userId)} · ${rupees(amount)}`,
    );
    const balanceLines = Object.entries(d.balances)
      .filter(([, amount]) => amount !== 0)
      .map(
        ([userId, amount]) =>
          `• ${name(userId)} ${amount < 0 ? "owes" : "is owed"} ${rupees(Math.abs(amount))}`,
      );
    const totalLine = `*Total · ${matched.length} ${matched.length === 1 ? "expense" : "expenses"} · ${rupees(total)}*`;
    const sections = [
      scope,
      rows.length ? rows.join("\n") : "No expenses matched these filters.",
      ...(evidence.truncated
        ? ["Showing 30 expenses. Shares and total cover every match."]
        : []),
      ...(shareLines.length
        ? ["*Shares across these expenses*\n" + shareLines.join("\n")]
        : []),
      "*Current group balances*\n" +
        (balanceLines.join("\n") || "Everyone is settled."),
      totalLine,
    ];
    return { content: sections.join("\n\n"), evidence };
  }
  let content = "";
  if (q.metric === "balance" || q.metric === "settlements") {
    const ids = d.members.map((m) => m.id),
      net = balances(ids, d.expenses, d.settlements);
    total = net[q.person!] ?? 0;
    evidence.total = total;
    evidence.rows = [];
    evidence.expenseIds = [];
    evidence.matchingCount = 0;
    evidence.truncated = false;
    if (q.metric === "balance")
      content = `${person!.name}: ${total < 0 ? "owes" : total > 0 ? "is owed" : "is settled at"} ${rupees(Math.abs(total))} in current net balance. Recorded payments are included.`;
    else {
      evidence.transfers = simplify(net).filter((t) => t.from === q.person);
      content = evidence.transfers.length
        ? "Suggested settlement transfers (not original pairwise debts):\n" +
          evidence.transfers
            .map((t) => `${name(t.from)} → ${name(t.to)}: ${rupees(t.amount)}`)
            .join("\n")
        : "No outgoing settlement transfer is suggested for this member.";
    }
  } else if (q.metric === "payments") {
    const payments = d.settlements.filter(
      (s) =>
        !s.reversed &&
        s.from === q.person &&
        (!q.from || s.date >= q.from) &&
        (!q.to || s.date <= q.to),
    );
    evidence.total = payments.reduce((sum, s) => sum + s.amount, 0);
    evidence.rows = [];
    evidence.expenseIds = [];
    evidence.truncated = false;
    evidence.matchingCount = payments.length;
    content = `${person!.name} recorded ${payments.length} outgoing payments totaling ${rupees(evidence.total)}. These are recorded repayments, not expense spending.`;
  } else if (q.metric === "ranking" || q.metric === "breakdown") {
    const values = new Map<string, number>();
    for (const e of matched) {
      const key =
        (q.groupBy ?? (q.metric === "ranking" ? "payer" : "category")) ===
        "payer"
          ? e.paidBy
          : e.category;
      values.set(key, (values.get(key) ?? 0) + e.amount);
    }
    evidence.values = [...values]
      .map(([label, amount]) => ({
        label:
          (q.groupBy ?? (q.metric === "ranking" ? "payer" : "category")) ===
          "payer"
            ? name(label)
            : label,
        amount,
      }))
      .sort((a, b) => b.amount - a.amount || a.label.localeCompare(b.label));
    content =
      (q.metric === "ranking"
        ? "Paid amount ranking (equal amounts are tied):"
        : "Spending breakdown:") +
      "\n" +
      evidence.values.map((v) => `${v.label}: ${rupees(v.amount)}`).join("\n");
  } else if (q.metric === "list")
    content =
      `${matched.length} matching expenses totaling ${rupees(total)}:\n` +
      evidence.rows
        .map((e) => `${e.date} · ${e.description} · ${rupees(e.amount)}`)
        .join("\n") +
      (evidence.truncated
        ? "\nShowing the first 30; totals cover all matches."
        : "");
  else
    content = `${q.metric === "paid" ? person!.name + " paid" : q.metric === "share" ? person!.name + "’s allocated expense share is" : q.metric === "count" ? "Expense count: " + matched.length + ". Total:" : "Total spent:"} ${rupees(total)} across ${matched.length} matching expenses.`;
  if (
    !matched.length &&
    !["balance", "settlements", "payments"].includes(q.metric)
  )
    content = "No expenses matched these filters. Total: " + rupees(0) + ".";
  return { content: scope + "\n" + content, evidence };
}
