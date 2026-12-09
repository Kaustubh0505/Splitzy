"use client";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { ArrowRight, Copy, Check, Link as LinkIcon } from "lucide-react";
import { paise, type GroupDetail, type User } from "@splitzy/contracts";
import { api, json, money, today } from "@/lib/api";
import { Button } from "./ui/button";
const groupForm = z.object({
  name: z.string().trim().min(1, "Give your group a name.").max(80),
  description: z.string().trim().max(200),
  kind: z.enum(["Trip", "Home", "Other"]),
});
export function GroupForm({
  onSaved,
  onCancel,
  detail,
}: {
  onSaved: (id: string) => void;
  onCancel: () => void;
  detail?: GroupDetail;
}) {
  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<z.infer<typeof groupForm>>({
    resolver: zodResolver(groupForm),
    defaultValues: {
      name: detail?.group.name ?? "",
      description: detail?.group.description ?? "",
      kind: (detail?.group.kind as "Trip") ?? "Trip",
    },
  });
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  async function submit(data: z.infer<typeof groupForm>) {
    setBusy(true);
    try {
      const g = await api<{ id: string }>(
        detail ? `/groups/${detail.group.id}` : "/groups",
        {
          method: detail ? "PATCH" : "POST",
          body: json(
            detail
              ? {
                  name: data.name,
                  description: data.description,
                  version: detail.group.version,
                }
              : data,
          ),
        },
      );
      onSaved(g.id);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <form onSubmit={handleSubmit(submit)} className="stack-form">
      <label>
        Group name
        <input
          autoFocus
          placeholder="e.g. A weekend in Goa"
          {...register("name")}
        />
        {errors.name && (
          <span className="field-error">{errors.name.message}</span>
        )}
      </label>
      <label>
        A little context <span className="optional">(optional)</span>
        <input
          placeholder="What are you sharing?"
          {...register("description")}
        />
      </label>
      {!detail && (
        <label>
          Group type
          <select {...register("kind")}>
            <option>Trip</option>
            <option>Home</option>
            <option>Other</option>
          </select>
        </label>
      )}
      <p className="form-hint">
        Expenses are recorded in Indian rupees (INR). You can invite friends
        after creating the group.
      </p>
      {error && (
        <p role="alert" className="form-error">
          {error}
        </p>
      )}
      <footer className="form-footer">
        <Button type="button" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
        <Button disabled={busy}>
          {busy ? "Saving…" : detail ? "Save group" : "Create group"}
          <ArrowRight size={16} />
        </Button>
      </footer>
    </form>
  );
}
export function InviteForm({
  detail,
  onUpdated,
}: {
  detail: GroupDetail;
  onUpdated: () => void;
}) {
  const [link, setLink] = useState(""),
    [copied, setCopied] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  async function generate() {
    setBusy(true);
    setError("");
    try {
      const i = await api<{ token: string }>(
        `/groups/${detail.group.id}/invitations`,
        { method: "POST" },
      );
      setLink(window.location.origin + "/join?token=" + i.token);
      onUpdated();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function revoke(id: string) {
    setBusy(true);
    try {
      await api(`/groups/${detail.group.id}/invitations/${id}`, {
        method: "DELETE",
      });
      onUpdated();
      setLink("");
      setCopied(false);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="stack-form">
      <div className="invite-explainer">
        <LinkIcon size={24} />
        <p>
          Share a private invitation with a friend. They’ll sign in or create an
          account before joining.
        </p>
      </div>
      <p className="muted">
        Each link works once and expires after seven days.
      </p>
      {link ? (
        <>
          <div className="copy-link">
            <input
              aria-label="Invitation link"
              value={link}
              readOnly
              onFocus={(e) => e.target.select()}
            />
            <Button
              variant="outline"
              aria-label="Copy invitation link"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(link);
                  setError("");
                  setCopied(true);
                } catch {
                  setError("Copy the selected link from the field.");
                }
              }}
            >
              {copied ? <Check size={16} /> : <Copy size={16} />}
            </Button>
          </div>
          <span className="copy-status" role="status">
            {copied ? "Invitation link copied." : ""}
          </span>
        </>
      ) : (
        <Button onClick={generate} disabled={busy}>
          {busy ? "Creating…" : "Create invitation link"}
          <ArrowRight size={16} />
        </Button>
      )}
      <div className="invitation-list">
        {detail.invitations
          .filter(
            (i) => !i.revoked && !i.used && new Date(i.expiresAt) > new Date(),
          )
          .map((i) => (
            <div className="list-line" key={i.id}>
              <span>
                Expires{" "}
                {new Date(i.expiresAt).toLocaleDateString("en-IN", {
                  day: "numeric",
                  month: "short",
                })}
              </span>
              <Button
                size="sm"
                variant="ghost"
                disabled={busy}
                onClick={() => revoke(i.id)}
              >
                Revoke link
              </Button>
            </div>
          ))}
      </div>
      {error && (
        <p role="alert" className="form-error">
          {error}
        </p>
      )}
    </div>
  );
}
export function SettlementForm({
  detail,
  user,
  onSaved,
  onCancel,
}: {
  detail: GroupDetail;
  user: User;
  onSaved: () => void;
  onCancel: () => void;
}) {
  const suggested = detail.transfers.find((t) => t.from === user.id);
  const receivers = detail.members.filter(
    (m) =>
      m.id !== user.id &&
      (detail.balances[m.id] ?? 0) > 0 &&
      detail.group.members.includes(m.id),
  );
  const { register, handleSubmit } = useForm<{
    to: string;
    amount: string;
    date: string;
    note: string;
  }>({
    defaultValues: {
      to: suggested?.to ?? receivers[0]?.id ?? "",
      amount: suggested ? (suggested.amount / 100).toFixed(2) : "",
      date: today(user.timezone),
      note: "",
    },
  });
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const owe = -(detail.balances[user.id] ?? 0);
  async function submit(data: {
    to: string;
    amount: string;
    date: string;
    note: string;
  }) {
    setBusy(true);
    try {
      await api(`/groups/${detail.group.id}/settlements`, {
        method: "POST",
        body: json({ ...data, amount: paise(data.amount) }),
      });
      onSaved();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <form className="stack-form" onSubmit={handleSubmit(submit)}>
      <div className="notice">
        This records a payment you’ve already sent. Splitzy does not move money
        or verify bank transfers.
      </div>
      {owe <= 0 ? (
        <p>
          You don’t owe a payment in this group. The sender can record their
          payment from their account.
        </p>
      ) : (
        <>
          <p className="muted">
            Your outstanding amount: <strong>{money(owe)}</strong>
          </p>
          <label>
            Who did you pay?
            <select {...register("to", { required: true })}>
              {receivers.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
          </label>
          <div className="form-grid">
            <label>
              Amount (₹)
              <input
                autoFocus
                inputMode="decimal"
                {...register("amount", { required: true })}
              />
            </label>
            <label>
              Payment date
              <input type="date" {...register("date", { required: true })} />
            </label>
          </div>
          <label>
            Note <span className="optional">(optional)</span>
            <input placeholder="e.g. Sent via UPI" {...register("note")} />
          </label>
        </>
      )}
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      <footer className="form-footer">
        <Button type="button" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
        <Button disabled={busy || owe <= 0}>
          {busy ? "Recording…" : "Record payment"}
          <Check size={16} />
        </Button>
      </footer>
    </form>
  );
}
