"use client";
import { useEffect, useEffectEvent, useState } from "react";
import type { User } from "@splitzy/contracts";
import { api, ApiError } from "@/lib/api";
import { Button } from "./ui/button";

const base = "/auth/whatsapp/device";
type Challenge = { code: string; url: string };
type Status = Partial<Challenge> & { user?: User; completed?: boolean };

export function WhatsAppSignIn({
  onSignedIn,
}: {
  onSignedIn: (user: User) => Promise<void>;
}) {
  const [stage, setStage] = useState<
    "checking" | "idle" | "pending" | "opening"
  >("checking");
  const [challenge, setChallenge] = useState<Challenge>();
  const [copiedCode, setCopiedCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const open = useEffectEvent(async (user: User) => {
    setStage("opening");
    try {
      await onSignedIn(user);
    } catch (failure) {
      setError((failure as Error).message);
      setStage("idle");
    }
  });

  useEffect(() => {
    if (stage !== "checking" && stage !== "pending") return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    let checking = false;
    let stopped = false;
    async function check() {
      if (checking || stopped) return;
      clearTimeout(timer);
      checking = true;
      let retry = false;
      let waitingForSession = false;
      try {
        const data = await api<Status>(
          base + "/finish",
          {
            method: "POST",
            signal: AbortSignal.any([
              controller.signal,
              AbortSignal.timeout(5000),
            ]),
          },
          false,
        );
        if (controller.signal.aborted) return;
        if (data.user) {
          await open(data.user);
        } else if (data.completed) {
          waitingForSession = true;
          const user = await api<User>(
            "/auth/me",
            { signal: controller.signal },
            false,
          );
          if (!controller.signal.aborted) await open(user);
        } else if (data.code && data.url) {
          setChallenge({ code: data.code, url: data.url });
          setStage("pending");
          retry = true;
        } else {
          if (stage === "pending")
            setError("This request expired. Start a new WhatsApp sign-in.");
          setStage("idle");
        }
      } catch (failure) {
        if (controller.signal.aborted) return;
        if (
          (waitingForSession &&
            failure instanceof ApiError &&
            failure.status === 401) ||
          (stage === "pending" &&
            (!(failure instanceof ApiError) || failure.status >= 500))
        ) {
          retry = true;
        } else {
          if (stage === "pending") setError((failure as Error).message);
          setStage("idle");
        }
      } finally {
        checking = false;
        if (retry && !stopped) timer = setTimeout(() => void check(), 2500);
      }
    }
    void check();
    window.addEventListener("focus", check);
    return () => {
      stopped = true;
      controller.abort();
      clearTimeout(timer);
      window.removeEventListener("focus", check);
    };
  }, [stage]);

  async function start() {
    setBusy(true);
    setError("");
    try {
      const data = await api<Challenge>(
        base + "/start",
        { method: "POST", signal: AbortSignal.timeout(10000) },
        false,
      );
      setChallenge(data);
      setStage("pending");
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function copyCode(code: string) {
    try {
      await navigator.clipboard.writeText(code);
      setCopiedCode(code);
      setError("");
    } catch {
      setError(
        "Could not copy the code. Select and copy it from the message above.",
      );
    }
  }

  async function cancel() {
    setBusy(true);
    setError("");
    try {
      await api(
        base + "/cancel",
        { method: "POST", signal: AbortSignal.timeout(10000) },
        false,
      );
      setChallenge(undefined);
      setStage("idle");
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="stack-form">
      {stage === "opening" ? (
        <p role="status">Opening Splitzy…</p>
      ) : stage === "pending" && challenge ? (
        <>
          <p>
            Send <strong>{challenge.code}</strong> to Splitzy on WhatsApp within
            five minutes.
          </p>
          <Button
            type="button"
            variant="outline"
            onClick={() => void copyCode(challenge.code)}
          >
            {copiedCode === challenge.code ? "Code copied" : "Copy code"}
          </Button>
          <Button asChild variant="outline">
            <a href={challenge.url} target="_blank" rel="noopener noreferrer">
              Open WhatsApp
            </a>
          </Button>
          <p role="status" className="muted">
            Waiting for your message. You can return in any tab in this browser.
          </p>
          <Button
            type="button"
            variant="ghost"
            disabled={busy}
            onClick={() => void cancel()}
          >
            Cancel WhatsApp sign-in
          </Button>
        </>
      ) : (
        <Button
          type="button"
          variant="outline"
          disabled={stage === "checking" || busy}
          onClick={() => void start()}
        >
          {busy ? "Getting sign-in code…" : "Continue with WhatsApp"}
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
