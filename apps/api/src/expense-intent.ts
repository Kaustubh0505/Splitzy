import { allocate } from "../../../packages/expense-core/src/index";
import { z } from "zod";
import {
  category,
  dateRange,
  expenseSchema,
  paise,
  type GroupDetail,
} from "@splitzy/contracts";
const refs = z.array(z.string().max(100)).max(50);
const item = z
  .object({
    label: z.string().nullable(),
    amount: z.string().nullable(),
    splitType: z.enum(["EQUAL", "EXACT"]).nullable(),
    participants: refs.nullable(),
    exact: z
      .array(z.object({ person: z.string(), amount: z.string() }).strict())
      .nullable(),
  })
  .strict();
export const expenseIntentSchema = z
  .object({
    amount: z.string().max(30).nullable(),
    description: z.string().max(120).nullable(),
    payer: z.string().max(100).nullable(),
    participants: refs.nullable(),
    exclude: refs.nullable(),
    date: z.string().nullable(),
    period: z.enum(["today", "yesterday"]).nullable(),
    category: category.nullable(),
    splitType: z.enum(["EQUAL", "EXACT"]).nullable(),
    parts: z.array(item).max(20).nullable(),
  })
  .strict();
export type ExpenseIntent = z.infer<typeof expenseIntentSchema>;
export const emptyExpenseIntent = (): ExpenseIntent =>
  Object.fromEntries(
    Object.keys(expenseIntentSchema.shape).map((k) => [k, null]),
  ) as ExpenseIntent;
export function mergeExpenseIntent(
  base: ExpenseIntent | undefined,
  patch: ExpenseIntent,
): ExpenseIntent {
  const next = {
    ...emptyExpenseIntent(),
    ...base,
    ...Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== null)),
  };
  if (patch.exclude?.length)
    next.exclude = [...new Set([...(base?.exclude ?? []), ...patch.exclude])];
  if (patch.participants !== null && patch.exclude === null)
    next.exclude = null;
  if (patch.period) next.date = null;
  if (patch.date) next.period = null;
  return next;
}
export function resolveExpenseIntent(
  draft: ExpenseIntent,
  d: GroupDetail,
  actor: string,
  timezone: string,
  now = new Date(),
) {
  const active = d.members.filter((m) => d.group.members.includes(m.id));
  const person = (ref: string): string => {
    const n = ref.trim().normalize("NFKC").toLowerCase();
    if (["i", "me", "my", "myself", "current_user"].includes(n)) {
      if (!active.some((m) => m.id === actor))
        throw Error("You are no longer an active member.");
      return actor;
    }
    const exact = active.filter(
      (m) => m.id === ref || m.name.normalize("NFKC").toLowerCase() === n,
    );
    const matches = exact.length
      ? exact
      : active.filter((m) => m.name.toLowerCase().split(/\s+/).includes(n));
    if (matches.length !== 1)
      throw Error(
        matches.length
          ? `Which ${ref} do you mean? Use the full name or member ID.`
          : `Who is ${ref}? Choose an active member of this group.`,
      );
    return matches[0].id;
  };
  const paidBy = person(draft.payer ?? "me");
  const excluded = (draft.exclude ?? []).map(person);
  const participants = [
    ...new Set((draft.participants ?? active.map((m) => m.id)).map(person)),
  ].filter((id) => !excluded.includes(id));
  if (!participants.length)
    throw Error(
      "Who should share this expense? At least one participant is required.",
    );
  if (!draft.amount) throw Error("How much was the expense in rupees?");
  const amount = paise(draft.amount);
  const splitType = draft.splitType ?? "EQUAL";
  if (splitType === "EXACT" && !draft.parts)
    throw Error("What exact amount should each participant share?");
  const parts = draft.parts?.map((p) => {
    const people = p.participants
      ? [...new Set(p.participants.map(person))]
      : participants;
    const exact = p.exact
      ? Object.fromEntries(
          p.exact.map((v) => [person(v.person), paise(v.amount)]),
        )
      : undefined;
    const mode = p.splitType ?? splitType;
    if (mode === "EXACT" && !exact)
      throw Error("What exact amount should each participant share?");
    if (!p.amount) throw Error("What is the amount for each item?");
    return {
      label: p.label ?? "Shared expense",
      amount: paise(p.amount),
      splitType: mode,
      participants: people,
      ...(exact ? { exact } : {}),
    };
  }) ?? [
    {
      label: draft.description ?? "Shared expense",
      amount,
      splitType,
      participants,
    },
  ];
  const expense = expenseSchema.parse({
    description: draft.description ?? "Shared expense",
    amount,
    currency: "INR",
    paidBy,
    date: draft.date ?? dateRange(draft.period ?? "today", timezone, now).from,
    category: draft.category ?? "Other",
    parts,
  });
  allocate(expense, d.group.members);
  const defaults = [
    "payer",
    "participants",
    "description",
    "date",
    "category",
    "splitType",
  ].filter((k) =>
    k === "date"
      ? !draft.date && !draft.period
      : draft[k as keyof ExpenseIntent] === null,
  );
  return { expense, defaults };
}

// Legacy and MCP-created new-expense previews can be revised without changing ledger data.
export function expenseToIntent(value: unknown): ExpenseIntent {
  const expense = expenseSchema.parse(value);
  const rupees = (amount: number) => (amount / 100).toFixed(2);
  return {
    ...emptyExpenseIntent(),
    amount: rupees(expense.amount),
    description: expense.description,
    payer: expense.paidBy,
    date: expense.date,
    category: expense.category,
    parts: expense.parts.map((p) => ({
      label: p.label,
      amount: rupees(p.amount),
      splitType: p.splitType,
      participants: p.participants,
      exact: p.exact
        ? Object.entries(p.exact).map(([person, amount]) => ({
            person,
            amount: rupees(amount),
          }))
        : null,
    })),
  };
}
