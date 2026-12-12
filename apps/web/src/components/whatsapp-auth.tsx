"use client";
import { useEffect, useEffectEvent, useState } from "react";
import type { User } from "@splitzy/contracts";
import { api, ApiError, json } from "@/lib/api";
import { Button } from "./ui/button";

type Challenge = { id: string; proof: string; code: string; url: string };

export function WhatsAppAuth({
  link = false,
  onSignedIn,
}: {
  link?: boolean;
  onSignedIn?: (user: User) => Promise<void>;
}) {
  const [challenge, setChallenge] = useState<Challenge>();
  const [busy, setBusy] = useState(false);
  const [linked, setLinked] = useState(false);
  const [error, setError] = useState("");
  const [verifiedUser, setVerifiedUser] = useState<User>();
  const base = "/auth/whatsapp" + (link ? "/link" : "");

  async function openSplitzy(user: User) {
    setBusy(true);
    setError("");
    try {
      await onSignedIn?.(user);
      setVerifiedUser(undefined);
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const approved = useEffectEvent((user: User) => {
    setChallenge(undefined);
    if (link) {
      setLinked(true);
    } else {
      setVerifiedUser(user);
      void openSplitzy(user);
    }
  });

  useEffect(() => {
    if (!challenge) return;
    const controller = new AbortController();
    const end = Date.now() + 5 * 60_000;
    let timer: ReturnType<typeof setTimeout>;
    let checking = false;
    const current = challenge;
    function check() {
      if (checking || controller.signal.aborted) return;
      clearTimeout(timer);
      checking = true;
      void poll().finally(() => {
        checking = false;
      });
    }
    async function poll() {
      try {
        const result = await api<{ pending?: boolean; user?: User }>(
          base + "/finish",
          {
            method: "POST",
            body: json({ id: current.id, proof: current.proof }),
            signal: AbortSignal.any([
              controller.signal,
              AbortSignal.timeout(10000),
            ]),
          },
        );
        if (controller.signal.aborted) return;
        if (result.user) {
          approved(result.user);
          return;
        }
      } catch (failure) {
        if (controller.signal.aborted) return;
        if (failure instanceof ApiError && failure.status < 500) {
          setError(failure.message);
          setChallenge(undefined);
          return;
        }
      }
      if (Date.now() >= end) {
        setError("This request expired. Start a new WhatsApp request.");
        setChallenge(undefined);
      } else {
        timer = setTimeout(check, 2500);
      }
    }
    timer = setTimeout(check, 1500);
    window.addEventListener("focus", check);
    return () => {
      controller.abort();
      clearTimeout(timer);
      window.removeEventListener("focus", check);
    };
  }, [base, challenge, link]);

  async function start() {
    setBusy(true);
    setError("");
    try {
      setChallenge(
        await api<Challenge>(base + "/start", {
          method: "POST",
          signal: AbortSignal.timeout(10000),
        }),
      );
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (linked) return <p role="status">WhatsApp connected.</p>;
  return (
    <div className="stack-form">
      {verifiedUser ? (
        <Button
          type="button"
          variant="outline"
          disabled={busy}
          onClick={() => void openSplitzy(verifiedUser)}
        >
          {busy ? "Opening Splitzy…" : "Open Splitzy"}
        </Button>
      ) : challenge ? (
        <>
          <p>
            Open WhatsApp and press Send on the prepared message. When Splitzy
            asks for the code, send <strong>{challenge.code}</strong> in the
            same chat.
          </p>
          <Button asChild variant="outline">
            <a href={challenge.url} target="_blank" rel="noopener noreferrer">
              Open WhatsApp
            </a>
          </Button>
          <details>
            <summary>WhatsApp didn’t fill in the first message</summary>
            <p>
              Copy this message into your private Splitzy WhatsApp chat and send
              it first.
            </p>
            <code className="break-all">LOGIN {challenge.id}</code>
          </details>
          <p role="status" className="muted">
            Waiting for WhatsApp approval. Keep this tab open.
          </p>
          <Button
            type="button"
            variant="ghost"
            onClick={() => setChallenge(undefined)}
          >
            Cancel WhatsApp request
          </Button>
        </>
      ) : (
        <Button type="button" variant="outline" disabled={busy} onClick={start}>
          {link ? "Connect WhatsApp" : "Continue with WhatsApp"}
        </Button>
      )}
      {error && (
        <p role="alert" className="form-error">
          {error}
        </p>
      )}
    </div>
  );
}
