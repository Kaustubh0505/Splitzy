import { z } from "zod";
export const id = z.string().regex(/^[a-f0-9]{24}$/, "Invalid identifier");
export const money = z.number().int().positive().max(1_000_000_000);
export const day = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine(
    (v) =>
      !Number.isNaN(Date.parse(v)) &&
      new Date(v).toISOString().slice(0, 10) === v,
    "Enter a valid date",
  );
export const category = z.enum([
  "Food",
  "Travel",
  "Stay",
  "Groceries",
  "Entertainment",
  "Other",
]);
export const partSchema = z.object({
  label: z.string().trim().min(1).max(80),
  amount: money,
  splitType: z.enum(["EQUAL", "EXACT"]),
  participants: z.array(id).min(1).max(50),
  exact: z
    .record(z.string(), z.number().int().nonnegative().max(1_000_000_000))
    .optional(),
});
export const expenseSchema = z.object({
  description: z.string().trim().min(1).max(120),
  amount: money,
  currency: z.literal("INR").default("INR"),
  paidBy: id,
  date: day,
  category,
  parts: z.array(partSchema).min(1).max(20),
});
export const settlementSchema = z.object({
  to: id,
  amount: money,
  date: day,
  note: z.string().trim().max(200).default(""),
});
export const groupSchema = z.object({
  name: z.string().trim().min(1).max(80),
  description: z.string().trim().max(200).default(""),
  kind: z.enum(["Trip", "Home", "Other"]).default("Trip"),
});
export const registerSchema = z.object({
  name: z.string().trim().min(2).max(60),
  email: z
    .email()
    .max(254)
    .transform((v) => v.toLowerCase()),
  password: z.string().min(10).max(72),
});
export const loginSchema = registerSchema.pick({ email: true, password: true });
export type ExpenseInput = z.infer<typeof expenseSchema>;
export type Part = z.infer<typeof partSchema>;
export interface Allocation {
  userId: string;
  amount: number;
}
export interface User {
  id: string;
  name: string;
  email: string;
  timezone: string;
}
export interface Group {
  id: string;
  name: string;
  description: string;
  kind: string;
  ownerId: string;
  members: string[];
  archived: boolean;
  version: number;
  demo: boolean;
  createdAt: string;
}
export interface Expense extends ExpenseInput {
  id: string;
  groupId: string;
  createdBy: string;
  version: number;
  reversed: boolean;
  allocations: Allocation[];
  createdAt: string;
}
export interface Settlement {
  id: string;
  groupId: string;
  from: string;
  to: string;
  amount: number;
  date: string;
  note: string;
  version: number;
  reversed: boolean;
  createdBy: string;
  createdAt: string;
}
export interface Audit {
  id: string;
  groupId: string;
  actorId: string;
  action: string;
  entityId: string;
  createdAt: string;
  before?: unknown;
  after?: unknown;
}
export interface Transfer {
  from: string;
  to: string;
  amount: number;
}
export interface GroupDetail {
  group: Group;
  members: User[];
  expenses: Expense[];
  settlements: Settlement[];
  audit: Audit[];
  balances: Record<string, number>;
  transfers: Transfer[];
  invitations: {
    id: string;
    expiresAt: string;
    revoked: boolean;
    used: boolean;
  }[];
}
export function paise(value: string): number {
  if (!/^\d+(\.\d{1,2})?$/.test(value.trim()))
    throw new Error("Use an amount with at most two decimal places.");
  const [whole, fraction = ""] = value.trim().split(".");
  const n = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  if (!Number.isSafeInteger(n) || n > 1_000_000_000)
    throw new Error("Amount is too large.");
  return n;
}

export interface AppConfig {
  googleAuthEnabled: boolean;
  demoMode: boolean;
}

export interface AuthProviders {
  password: boolean;
  google: boolean;
}
