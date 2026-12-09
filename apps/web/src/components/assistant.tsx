"use client";
import { useContext, useEffect, useState, useRef } from "react";
import { api, ApiError, json, money } from "@/lib/api";
import { Mic, Square } from "lucide-react";
import { canRecordVoice, recordVoice } from "@/lib/voice";
import type { AnswerEvidence } from "@splitzy/contracts";
import { DialogOpenContext } from "./ui/dialog";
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
  onSaved: (operation: string | undefined, amount: number) => Promise<void>;
  groupId: string;
  onViewEvidence: (e: AnswerEvidence) => void;
}) {
  const [conversation, setConversation] = useState<Conversation | null>(null),
    [message, setMessage] = useState(""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [enabled, setEnabled] = useState<boolean | null>(null);
  const [voiceEnabled, setVoiceEnabled] = useState(false);
  const [voiceState, setVoiceState] = useState<
    "idle" | "permission" | "recording" | "transcribing"
  >("idle");
  const voiceSession = useRef<AbortController | null>(null);
  const stopMic = useRef<(() => void) | null>(null);
  const voiceActive = voiceState !== "idle";
  const [arrival, setArrival] = useState<{
    first: number;
    preview?: string;
  } | null>(null);
  const open = useContext(DialogOpenContext);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = open;
    return () => {
      mounted.current = false;
      voiceSession.current?.abort();
    };
  }, [open]);
  useEffect(() => {
    let live = true;
    api<{ enabled: boolean; voiceEnabled?: boolean }>("/assistant/config")
      .then((c) => {
        return api<Conversation | null>(
          "/assistant/latest?groupId=" + encodeURIComponent(groupId),
        ).then((value) => {
          if (live) {
            setConversation(value);
            setEnabled(c.enabled);
            setVoiceEnabled(!!c.voiceEnabled && canRecordVoice());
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
  async function send(text: string) {
    if (!text.trim() || busy) return;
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
          body: json({ message: text, version: c.version, groupId }),
        },
      );
      if (!mounted.current) return;
      setArrival({
        first: c.messages.length,
        preview:
          next.pending?.id !== c.pending?.id ? next.pending?.id : undefined,
      });
      setConversation(next);
      setMessage("");
    } catch (e) {
      if (mounted.current) setError((e as Error).message);
    } finally {
      if (mounted.current) setBusy(false);
    }
  }
  function cancelVoice() {
    voiceSession.current?.abort();
    voiceSession.current = null;
    stopMic.current = null;
    setVoiceState("idle");
  }
  async function startVoice() {
    if (voiceSession.current || busy || composerLocked) return;
    const controller = new AbortController();
    voiceSession.current = controller;
    setVoiceState("permission");
    setError("");
    try {
      const clip = await recordVoice(
        controller.signal,
        (stop) => {
          stopMic.current = stop;
          setVoiceState("recording");
        },
        () => setVoiceState("transcribing"),
      );
      controller.signal.throwIfAborted();
      setVoiceState("transcribing");
      const { text } = await api<{ text: string }>(
        "/assistant/transcribe?groupId=" + encodeURIComponent(groupId),
        {
          method: "POST",
          headers: { "Content-Type": "audio/wav" },
          body: clip,
          signal: controller.signal,
        },
      );
      controller.signal.throwIfAborted();
      if (message.trim()) {
        const combined = message.trimEnd() + " " + text;
        setMessage(combined);
        if (combined.length > 2000)
          setError("Shorten your message to 2,000 characters before sending.");
      } else {
        setMessage(text);
        setVoiceState("idle");
        await send(text);
      }
    } catch (error) {
      if (!controller.signal.aborted && mounted.current) {
        setError(
          error instanceof DOMException && error.name === "NotAllowedError"
            ? "Microphone access was denied. Allow microphone access or type your message."
            : error instanceof ApiError
              ? error.message
              : "Could not capture speech. Try again or type your message.",
        );
      }
    } finally {
      if (mounted.current && voiceSession.current === controller) {
        voiceSession.current = null;
        stopMic.current = null;
        setVoiceState("idle");
      }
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
      const updated = await api<Conversation>(
        `/assistant/conversations/${conversation.id}?groupId=${groupId}`,
      );
      if (!mounted.current) return;
      setArrival({ first: conversation.messages.length });
      setConversation(updated);
      if (confirm)
        await onSaved(
          conversation.pending.operation,
          conversation.pending.expense.amount,
        );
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
          <div
            key={i}
            className={"assistant-message " + m.role}
            data-arrived={(!!arrival && i >= arrival.first) || undefined}
          >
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
          <section
            key={conversation.pending.id}
            data-arrived={
              arrival?.preview === conversation.pending.id || undefined
            }
            className="assistant-review"
            aria-label="Review expense"
          >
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
              <Button
                disabled={busy || voiceActive}
                onClick={() => decide(true)}
              >
                Confirm and save
              </Button>
              <Button
                variant="outline"
                disabled={
                  busy || voiceActive || conversation.status === "executing"
                }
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
      {busy && (
        <p role="status" className="assistant-busy">
          Getting answer
          <span aria-hidden="true" className="assistant-busy-dots">
            …
          </span>
          <span className="sr-only">…</span>
        </p>
      )}
      {conversation?.status === "saved" ? (
        <Button
          onClick={() => {
            setArrival(null);
            setConversation(null);
            setError("");
          }}
        >
          Start a new conversation
        </Button>
      ) : (
        <form
          className="stack-form"
          onSubmit={(e) => {
            e.preventDefault();
            if (!voiceActive && message.length <= 2000) void send(message);
          }}
        >
          <label>
            Your message
            <textarea
              value={message}
              maxLength={2000}
              rows={3}
              disabled={
                busy || voiceActive || composerLocked || enabled !== true
              }
              onChange={(e) => setMessage(e.target.value)}
              placeholder={
                conversation?.status === "pending"
                  ? "Change this preview, e.g. Actually Rahul paid"
                  : "Try: split 500 equally"
              }
            />
          </label>
          {voiceEnabled && (
            <p className="form-hint" id="voice-disclosure">
              Voice recordings go to Cloudflare. Speaking into an empty message
              sends the transcript to Groq automatically.
            </p>
          )}
          <div className="assistant-actions">
            <Button
              type="submit"
              disabled={
                busy ||
                voiceActive ||
                composerLocked ||
                enabled !== true ||
                !message.trim() ||
                message.length > 2000
              }
            >
              Send message
            </Button>
            {voiceEnabled && (
              <Button
                type="button"
                variant="outline"
                aria-describedby="voice-disclosure"
                disabled={
                  busy ||
                  composerLocked ||
                  voiceState === "permission" ||
                  voiceState === "transcribing"
                }
                onClick={() =>
                  voiceState === "recording"
                    ? stopMic.current?.()
                    : void startVoice()
                }
              >
                {voiceState === "recording" ? (
                  <span className="recording-indicator" aria-hidden="true">
                    <Square size={16} />
                  </span>
                ) : (
                  <Mic size={16} aria-hidden />
                )}
                {voiceState === "recording"
                  ? "Stop recording"
                  : "Record message"}
              </Button>
            )}
            {voiceActive && (
              <Button type="button" variant="ghost" onClick={cancelVoice}>
                Cancel voice
              </Button>
            )}
          </div>
          {voiceActive && (
            <p role="status">
              {voiceState === "permission"
                ? "Waiting for microphone permission…"
                : voiceState === "recording"
                  ? "Recording… up to 30 seconds"
                  : "Transcribing…"}
            </p>
          )}
        </form>
      )}
    </div>
  );
}
