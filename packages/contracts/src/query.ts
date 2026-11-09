import { z } from "zod";
import { day, id, category, paise, type Expense } from "./ledger";
export const metrics = [
  "list",
  "total",
  "count",
  "paid",
  "share",
  "balance",
  "settlements",
  "breakdown",
  "ranking",
  "payments",
] as const;
export const querySchema = z
  .object({
    metric: z.enum(metrics),
    person: id.optional(),
    payer: id.optional(),
    participant: id.optional(),
    category: category.optional(),
    search: z.string().max(100).optional(),
    from: day.optional(),
    to: day.optional(),
    amountOp: z.enum(["gt", "gte", "lt", "lte", "eq"]).optional(),
    amount: z.number().int().nonnegative().max(1_000_000_000).optional(),
    groupBy: z.enum(["category", "payer"]).optional(),
  })
  .strict();
export type ReadQuery = z.infer<typeof querySchema>;
export const draftSchema = z
  .object({
    metric: z.enum(metrics).nullable(),
    person: z.string().max(100).nullable(),
    payer: z.string().max(100).nullable(),
    participant: z.string().max(100).nullable(),
    category: category.nullable(),
    search: z.string().max(100).nullable(),
    from: day.nullable(),
    to: day.nullable(),
    period: z
      .enum([
        "today",
        "yesterday",
        "last_week",
        "this_week",
        "this_month",
        "last_month",
        "last_7_days",
      ])
      .nullable(),
    amountOp: z.enum(["gt", "gte", "lt", "lte", "eq"]).nullable(),
    amount: z.string().max(30).nullable(),
    groupBy: z.enum(["category", "payer"]).nullable(),
    clear: z.array(
      z.enum([
        "person",
        "payer",
        "participant",
        "category",
        "search",
        "from",
        "to",
        "period",
        "amount",
        "amountOp",
        "groupBy",
      ]),
    ),
  })
  .strict();
export type DraftQuery = z.infer<typeof draftSchema>;
export interface AnswerEvidence {
  kind: string;
  query: ReadQuery;
  timezone: string;
  matchingCount: number;
  total: number;
  rows: { id: string; date: string; description: string; amount: number }[];
  expenseIds: string[];
  truncated: boolean;
  values?: { label: string; amount: number }[];
  transfers?: { from: string; to: string; amount: number }[];
  groupId: string;
}
export function timezoneOrDefault(value?: string) {
  try {
    if (!value) throw Error();
    new Intl.DateTimeFormat("en-CA", { timeZone: value }).format();
    return value;
  } catch {
    return "Asia/Kolkata";
  }
}
export function dateRange(period: string, timezone: string, now = new Date()) {
  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezoneOrDefault(timezone),
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
  const date = new Date(today + "T12:00:00Z"),
    iso = (d: Date) => d.toISOString().slice(0, 10),
    shift = (n: number) => {
      const d = new Date(date);
      d.setUTCDate(d.getUTCDate() + n);
      return d;
    };
  let from = new Date(date),
    to = new Date(date);
  const weekday = (date.getUTCDay() + 6) % 7;
  if (period === "yesterday") from = to = shift(-1);
  else if (period === "last_7_days") from = shift(-6);
  else if (period === "last_week") {
    from = shift(-weekday - 7);
    to = shift(-weekday - 1);
  } else if (period === "this_week") from = shift(-weekday);
  else if (period === "this_month") from.setUTCDate(1);
  else if (period === "last_month") {
    from.setUTCDate(1);
    from.setUTCMonth(from.getUTCMonth() - 1);
    to = new Date(date);
    to.setUTCDate(0);
  } else if (period !== "today") throw Error("Unsupported date expression.");
  return { from: iso(from), to: iso(to) };
}
export function resolveQuery(
  draft: DraftQuery,
  previous: ReadQuery | undefined,
  actor: string,
  members: { id: string; name: string }[],
  timezone: string,
  now = new Date(),
): ReadQuery {
  const changes = Object.fromEntries(
    Object.entries(draft).filter(
      ([k, v]) => v !== null && k !== "clear" && k !== "period",
    ),
  );
  const result: any = { ...previous, ...changes };
  for (const key of draft.clear) {
    if (key === "period") {
      delete result.from;
      delete result.to;
    } else delete result[key];
  }
  if (draft.period)
    Object.assign(result, dateRange(draft.period, timezone, now));
  for (const field of ["person", "payer", "participant"]) {
    const value = result[field];
    if (!value) continue;
    const normalized = String(value).trim().normalize("NFKC").toLowerCase();
    if (["i", "me", "my", "myself", "current_user"].includes(normalized)) {
      result[field] = actor;
      continue;
    }
    const exact = members.filter(
      (m) =>
        m.id === value || m.name.normalize("NFKC").toLowerCase() === normalized,
    );
    const matches = exact.length
      ? exact
      : members.filter((m) =>
          m.name
            .normalize("NFKC")
            .toLowerCase()
            .split(/\s+/)
            .includes(normalized),
        );
    if (matches.length !== 1)
      throw Error(
        matches.length
          ? `Which ${value} do you mean: ${matches.map((m) => `${m.name} (${m.id})`).join(" or ")}? Use the full name or member ID.`
          : `I could not find ${value} in this group. Which member do you mean?`,
      );
    result[field] = matches[0].id;
  }
  if (draft.amount !== null) result.amount = paise(draft.amount);
  if (!result.metric)
    throw Error(
      "Would you like expenses, paid amounts, allocated shares, or current balances?",
    );
  if (
    ["paid", "share", "balance", "settlements", "payments"].includes(
      result.metric,
    ) &&
    !result.person
  )
    result.person = actor;
  return querySchema.parse(result);
}

export function matchesReadExpense(e: Expense, q: ReadQuery): boolean {
  const threshold = q.amount;
  const amount =
    threshold === undefined
      ? true
      : q.amountOp === "gt"
        ? e.amount > threshold
        : q.amountOp === "gte"
          ? e.amount >= threshold
          : q.amountOp === "lt"
            ? e.amount < threshold
            : q.amountOp === "lte"
              ? e.amount <= threshold
              : e.amount === threshold;
  return (
    !e.reversed &&
    (!q.from || e.date >= q.from) &&
    (!q.to || e.date <= q.to) &&
    (!q.payer || e.paidBy === q.payer) &&
    (!q.participant || e.allocations.some((a) => a.userId === q.participant)) &&
    (!q.category || e.category === q.category) &&
    (!q.search ||
      e.description.toLowerCase().includes(q.search.toLowerCase())) &&
    amount &&
    (q.metric !== "paid" || e.paidBy === q.person) &&
    (q.metric !== "share" || e.allocations.some((a) => a.userId === q.person))
  );
}

export function mergeDraft(base: DraftQuery, patch: DraftQuery): DraftQuery {
  const merged: any = {
    ...base,
    ...Object.fromEntries(
      Object.entries(patch).filter(
        ([key, value]) => value !== null && key !== "clear",
      ),
    ),
    clear: [...base.clear, ...patch.clear],
  };
  for (const key of patch.clear) {
    merged[key] = null;
    if (key === "period") {
      merged.from = null;
      merged.to = null;
    }
  }
  return draftSchema.parse(merged);
}
