"use client";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { Plus, Trash2, ArrowRight, Check } from "lucide-react";
import { allocate } from "@splitzy/expense-core";
import {
  paise,
  type Expense,
  type ExpenseInput,
  type GroupDetail,
  type User,
} from "@splitzy/contracts";
import { Button } from "./ui/button";
import { api, json, money, today } from "@/lib/api";
type DraftPart = {
  label: string;
  amount: string;
  splitType: "EQUAL" | "EXACT";
  participants: string[];
  exact: Record<string, string>;
};
type Fields = {
  description: string;
  amount: string;
  paidBy: string;
  date: string;
  category: ExpenseInput["category"];
};
export function ExpenseEditor({
  detail,
  user,
  expense,
  onSaved,
  onCancel,
}: {
  detail: GroupDetail;
  user: User;
  expense?: Expense;
  onSaved: (amount: number) => void;
  onCancel: () => void;
}) {
  const active = detail.members.filter((m) =>
    detail.group.members.includes(m.id),
  );
  const {
    register,
    handleSubmit,
    watch,
    formState: { errors },
  } = useForm<Fields>({
    defaultValues: {
      description: expense?.description ?? "",
      amount: expense ? (expense.amount / 100).toFixed(2) : "",
      paidBy: expense?.paidBy ?? user.id,
      date: expense?.date ?? today(user.timezone),
      category: expense?.category ?? "Food",
    },
  });
  const [parts, setParts] = useState<DraftPart[]>(
    expense?.parts.map((p) => ({
      label: p.label,
      amount: (p.amount / 100).toFixed(2),
      splitType: p.splitType,
      participants: p.participants,
      exact: Object.fromEntries(
        Object.entries(p.exact ?? {}).map(([id, v]) => [
          id,
          (v / 100).toFixed(2),
        ]),
      ),
    })) ?? [
      {
        label: "Everyone’s share",
        amount: "",
        splitType: "EQUAL",
        participants: active.map((m) => m.id),
        exact: {},
      },
    ],
  );
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const total = watch("amount");
  function update(i: number, patch: Partial<DraftPart>) {
    setParts((current) =>
      current.map((p, j) => (i === j ? { ...p, ...patch } : p)),
    );
  }
  function build(fields: Fields): ExpenseInput {
    return {
      ...fields,
      amount: paise(fields.amount),
      currency: "INR",
      parts: parts.map((p, i) => ({
        label: p.label || `Part ${i + 1}`,
        amount: paise(parts.length === 1 ? fields.amount : p.amount),
        splitType: p.splitType,
        participants: p.participants,
        ...(p.splitType === "EXACT"
          ? {
              exact: Object.fromEntries(
                p.participants.map((id) => [id, paise(p.exact[id] || "0")]),
              ),
            }
          : {}),
      })),
    };
  }
  let preview: { userId: string; amount: number }[] = [];
  try {
    preview = allocate(build(watch()), detail.group.members);
  } catch {
    /* Incomplete forms do not have a valid preview yet. */
  }
  async function submit(fields: Fields) {
    setBusy(true);
    setError("");
    try {
      const data = build(fields);
      allocate(data, detail.group.members);
      await api(
        `/groups/${detail.group.id}/expenses${expense ? "/" + expense.id : ""}`,
        {
          method: expense ? "PATCH" : "POST",
          body: json(
            expense ? { version: expense.version, expense: data } : data,
          ),
        },
      );
      onSaved(data.amount);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <form onSubmit={handleSubmit(submit)} className="expense-form">
      <div className="form-grid">
        <label className="span-2">
          What was it for?
          <input
            autoFocus
            placeholder="e.g. Dinner by the beach"
            {...register("description", {
              required: "Add a description.",
              maxLength: 120,
            })}
          />
          {errors.description && (
            <span className="field-error">{errors.description.message}</span>
          )}
        </label>
        <label>
          Amount (₹)
          <input
            inputMode="decimal"
            placeholder="0.00"
            {...register("amount", { required: "Enter the total amount." })}
          />
          {errors.amount && (
            <span className="field-error">{errors.amount.message}</span>
          )}
        </label>
        <label>
          Date
          <input type="date" {...register("date", { required: true })} />
        </label>
        <label>
          Paid by
          <select {...register("paidBy")}>
            {active.map((m) => (
              <option key={m.id} value={m.id}>
                {m.id === user.id ? "You" : m.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Category
          <select {...register("category")}>
            {[
              "Food",
              "Travel",
              "Stay",
              "Groceries",
              "Entertainment",
              "Other",
            ].map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </label>
      </div>
      <div className="section-heading">
        <div>
          <h3>How should we split it?</h3>
          <p className="muted">One bill. Different shares, if you need them.</p>
        </div>
      </div>
      {parts.map((part, i) => (
        <section className="split-part" key={i}>
          <div className="split-top">
            {parts.length > 1 ? (
              <>
                <label className="grow">
                  Part name
                  <input
                    aria-label={`Part ${i + 1} name`}
                    value={part.label}
                    onChange={(e) => update(i, { label: e.target.value })}
                  />
                </label>
                <label className="part-amount">
                  Amount (₹)
                  <input
                    aria-label={`Part ${i + 1} amount`}
                    inputMode="decimal"
                    value={part.amount}
                    onChange={(e) => update(i, { amount: e.target.value })}
                  />
                </label>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label={`Remove part ${i + 1}`}
                  onClick={() => setParts(parts.filter((_, j) => i !== j))}
                >
                  <Trash2 size={17} />
                </Button>
              </>
            ) : (
              <strong>Split {total ? `₹${total}` : "the total"}</strong>
            )}
            <label className="split-rule">
              Split method
              <select
                aria-label={`Part ${i + 1} split method`}
                value={part.splitType}
                onChange={(e) =>
                  update(i, { splitType: e.target.value as "EQUAL" | "EXACT" })
                }
              >
                <option value="EQUAL">Equally</option>
                <option value="EXACT">Exact amounts</option>
              </select>
            </label>
          </div>
          <div className="participant-list">
            {active.map((m) => (
              <div className="participant" key={m.id}>
                <label className="check-label">
                  <input
                    type="checkbox"
                    checked={part.participants.includes(m.id)}
                    onChange={(e) =>
                      update(i, {
                        participants: e.target.checked
                          ? [...part.participants, m.id]
                          : part.participants.filter((id) => id !== m.id),
                      })
                    }
                  />
                  <span>{m.id === user.id ? "You" : m.name}</span>
                </label>
                {part.splitType === "EXACT" &&
                  part.participants.includes(m.id) && (
                    <input
                      className="exact-input"
                      aria-label={`${m.name} exact share for part ${i + 1}`}
                      placeholder="₹ 0.00"
                      inputMode="decimal"
                      value={part.exact[m.id] ?? ""}
                      onChange={(e) =>
                        update(i, {
                          exact: { ...part.exact, [m.id]: e.target.value },
                        })
                      }
                    />
                  )}
              </div>
            ))}
          </div>
        </section>
      ))}
      <Button
        type="button"
        variant="ghost"
        className="add-part"
        onClick={() =>
          setParts([
            ...parts.map((p) => ({ ...p, amount: p.amount || total })),
            {
              label: "",
              amount: "",
              splitType: "EQUAL",
              participants: active.map((m) => m.id),
              exact: {},
            },
          ])
        }
      >
        <Plus size={16} /> Add a separate split
      </Button>
      {preview.length > 0 ? (
        <div className="split-preview">
          <span className="preview-title">
            <Check size={16} /> Shares add up
          </span>
          {preview.map((a) => (
            <div key={a.userId}>
              <span>{active.find((m) => m.id === a.userId)?.name}</span>
              <strong>{money(a.amount)}</strong>
            </div>
          ))}
        </div>
      ) : (
        <p className="form-hint">
          The exact shares appear here when the amounts and participants add up.
        </p>
      )}
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      <footer className="form-footer">
        <Button
          type="button"
          variant="ghost"
          onClick={onCancel}
          disabled={busy}
        >
          Cancel
        </Button>
        <Button type="submit" disabled={busy}>
          {busy ? "Saving…" : expense ? "Save changes" : "Add expense"}
          {!busy && <ArrowRight size={16} />}
        </Button>
      </footer>
    </form>
  );
}
