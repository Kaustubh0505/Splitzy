"use client";
import { useEffect, useState, useRef } from "react";
import { api, json, money } from "@/lib/api";
import type { AnswerEvidence } from "@splitzy/contracts";
import { Button } from "./ui/button";
type Conversation = {
  id: string;
  groupId: string;
  version: number;
  status: string;
  messages: { role: string; content: string; evidence?: AnswerEvidence[] }[];
  pending?: {
    id: string;
    operation?: string;
    defaults?: string[];
    previous?: { description: string; amount: number; date: string };
    groupName: string;
    payer: string;
    expense: {
      description: string;
      amount: number;
      date: string;
      category: string;
    };
    shares: { name: string; amount: number }[];
  };
};
export function Assistant({
  onSaved,
  groupId,
  onViewEvidence,
}: {
  onSaved: (operation?: string) => Promise<void>;
  groupId: string;
  onViewEvidence: (e: AnswerEvidence) => void;
}) {
  const [conversation, setConversation] = useState<Conversation | null>(null),
    [message, setMessage] = useState(""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [enabled, setEnabled] = useState<boolean | null>(null);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    let live = true;
    api<{ enabled: boolean }>("/assistant/config")
      .then((c) => {
        return api<Conversation | null>(
          "/assistant/latest?groupId=" + encodeURIComponent(groupId),
        ).then((value) => {
          if (live) {
            setConversation(value);
            setEnabled(c.enabled);
          }
        });
      })
      .catch(() => {
        if (live)
          setError(
            "Could not load the assistant. Close this dialog and try again.",
          );
      });
    return () => {
      live = false;
    };
  }, [groupId]);
  async function send(e: React.FormEvent) {
    e.preventDefault();
    if (!message.trim() || busy) return;
    setBusy(true);
    setError("");
    try {
      const c =
        conversation ??
        (await api<Conversation>("/assistant/conversations", {
          method: "POST",
          body: json({ groupId }),
        }));
      if (!mounted.current) return;
      setConversation(c);
      const next = await api<Conversation>(
        `/assistant/conversations/${c.id}/messages`,
        {
          method: "POST",
          body: json({ message, version: c.version, groupId }),
        },
      );
      if (!mounted.current) return;
      setConversation(next);
      setMessage("");
    } catch (e) {
      if (mounted.current) setError((e as Error).message);
    } finally {
      if (mounted.current) setBusy(false);
    }
  }
  async function decide(confirm: boolean) {
    if (!conversation?.pending) return;
    setBusy(true);
    setError("");
    try {
      await api(`/assistant/conversations/${conversation.id}/decision`, {
        method: "POST",
        body: json({ pendingId: conversation.pending.id, confirm, groupId }),
      });
      setConversation(
        await api<Conversation>(
          `/assistant/conversations/${conversation.id}?groupId=${groupId}`,
        ),
      );
      if (confirm && mounted.current)
        await onSaved(conversation.pending.operation);
    } catch (e) {
      if (mounted.current) setError((e as Error).message);
    } finally {
      if (mounted.current) setBusy(false);
    }
  }
  const composerLocked =
    conversation?.status === "executing" ||
    (conversation?.status === "pending" &&
      !!conversation.pending?.operation &&
      conversation.pending.operation !== "create_expense");
  return (
    <div className="assistant-panel stack-form">
      <p className="form-hint">
        Describe an expense, ask for this group’s balances, or search its
        expenses. Review every expense before it is saved. Messages and group
        member names are sent to Groq.
      </p>
      {enabled === false && (
        <p role="status">
          The assistant needs a server-side GROQ_API_KEY. Your manual expense
          tools remain available.
        </p>
      )}
      <div className="assistant-messages" aria-live="polite">
        {!conversation && (
          <div className="assistant-empty">
            <strong>A little less to keep track of.</strong>
            <p>
              Try “What is our total spend?” or “I paid ₹1,500 for dinner,
              shared equally with everyone.”
            </p>
          </div>
        )}
        {conversation?.messages.map((m, i) => (
          <div key={i} className={"assistant-message " + m.role}>
            <strong>{m.role === "user" ? "You" : "Splitzy"}</strong>
            <p>{m.content}</p>
            {m.evidence
              ?.filter((e) => e.groupId === groupId && e.rows.length > 0)
              .map((e, index) => (
                <div key={index} className="assistant-evidence">
                  <span>
                    {e.matchingCount} matching expenses · {e.timezone}
                    {e.truncated ? " · preview limited to 30" : ""}
                  </span>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => onViewEvidence(e)}
                  >
                    View matching expenses
                    {m.evidence!.length > 1 ? ` (${index + 1})` : ""}
                  </Button>
                </div>
              ))}
          </div>
        ))}
      </div>
      {["pending", "executing"].includes(conversation?.status ?? "") &&
        conversation?.pending && (
          <section className="assistant-review" aria-label="Review expense">
            <span className="eyebrow">
              {conversation.pending.operation === "reverse_expense"
                ? "REVIEW EXPENSE REVERSAL"
                : conversation.pending.operation === "update_expense"
                  ? "REVIEW EXPENSE UPDATE"
                  : conversation.pending.operation === "record_settlement"
                    ? "REVIEW RECORDED PAYMENT"
                    : "READY FOR YOUR REVIEW"}
            </span>
            <h3>{conversation.pending.expense.description}</h3>
            {conversation.pending.previous && (
              <p>
                Existing expense: {conversation.pending.previous.description} ·{" "}
                {money(conversation.pending.previous.amount)} ·{" "}
                {conversation.pending.previous.date}
              </p>
            )}
            <strong>{money(conversation.pending.expense.amount)}</strong>
            <p>
              {conversation.pending.groupName} ·{" "}
              {conversation.pending.expense.date} ·{" "}
              {conversation.pending.operation !== "record_settlement" &&
                conversation.pending.expense.category}
            </p>
            <p>
              {conversation.pending.operation === "record_settlement"
                ? "Sender: "
                : "Paid by "}
              {conversation.pending.payer}
            </p>
            {!!conversation.pending.defaults?.length && (
              <p className="form-hint">
                Defaults applied: {conversation.pending.defaults.join(", ")}.
                Tell me what to change before saving.
              </p>
            )}
            <ul>
              {conversation.pending.shares.map((s, i) => (
                <li key={i}>
                  {s.name}
                  <strong>{money(s.amount)}</strong>
                </li>
              ))}
            </ul>
            <div className="assistant-actions">
              <Button disabled={busy} onClick={() => decide(true)}>
                Confirm and save
              </Button>
              <Button
                variant="outline"
                disabled={busy || conversation.status === "executing"}
                onClick={() => decide(false)}
              >
                Cancel
              </Button>
            </div>
          </section>
        )}
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      {busy && <p role="status">Working on your request…</p>}
      {conversation?.status === "saved" ? (
        <Button
          onClick={() => {
            setConversation(null);
            setError("");
          }}
        >
          Start a new conversation
        </Button>
      ) : (
        <form className="stack-form" onSubmit={send}>
          <label>
            Your message
            <textarea
              value={message}
              maxLength={2000}
              rows={3}
              disabled={busy || composerLocked || enabled !== true}
              onChange={(e) => setMessage(e.target.value)}
              placeholder={
                conversation?.status === "pending"
                  ? "Change this preview, e.g. Actually Rahul paid"
                  : "Try: split 500 equally"
              }
            />
          </label>
          <Button
            type="submit"
            disabled={
              busy || composerLocked || enabled !== true || !message.trim()
            }
          >
            Send message
          </Button>
        </form>
      )}
    </div>
  );
}
