"use client";
import { useEffect, useState, useRef } from "react";
import { api, json, money } from "@/lib/api";
import { Button } from "./ui/button";
type Conversation = {
  id: string;
  groupId: string;
  version: number;
  status: string;
  messages: { role: string; content: string }[];
  pending?: {
    id: string;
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
}: {
  onSaved: () => Promise<void>;
  groupId: string;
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
      if (confirm && mounted.current) await onSaved();
    } catch (e) {
      if (mounted.current) setError((e as Error).message);
    } finally {
      if (mounted.current) setBusy(false);
    }
  }
  const pending =
    conversation?.status === "pending" || conversation?.status === "executing";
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
          </div>
        ))}
      </div>
      {pending && conversation?.pending && (
        <section className="assistant-review" aria-label="Review expense">
          <span className="eyebrow">READY FOR YOUR REVIEW</span>
          <h3>{conversation.pending.expense.description}</h3>
          <strong>{money(conversation.pending.expense.amount)}</strong>
          <p>
            {conversation.pending.groupName} ·{" "}
            {conversation.pending.expense.date} ·{" "}
            {conversation.pending.expense.category}
          </p>
          <p>Paid by {conversation.pending.payer}</p>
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
              disabled={busy || pending || enabled !== true}
              onChange={(e) => setMessage(e.target.value)}
              placeholder="What would you like to keep track of?"
            />
          </label>
          <Button
            type="submit"
            disabled={busy || pending || enabled !== true || !message.trim()}
          >
            Send message
          </Button>
        </form>
      )}
    </div>
  );
}
