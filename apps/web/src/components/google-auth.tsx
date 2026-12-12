"use client";
import { WhatsAppAuth } from "./whatsapp-auth";
import { AppearanceSelector } from "./appearance";
import { useEffect, useState } from "react";
import type { AuthProviders, User } from "@splitzy/contracts";
import { api, ApiError, json } from "@/lib/api";
import { McpTokens } from "./mcp-tokens";
import { Button } from "./ui/button";

export const googleConfirmationStatus = "google_confirm_existing";

export const googleMessages: Record<string, string> = {
  google_disabled:
    "Google sign-in is not configured yet. Use your email and password.",
  google_cancelled:
    "Google sign-in was cancelled. You can try again or use your password.",
  google_expired:
    "This Google sign-in attempt expired or was already used. Please try again.",
  google_invalid: "Google could not verify this sign-in. Please start again.",
  google_unavailable:
    "Google sign-in could not be completed. Please try again.",
  google_account_exists:
    "An account with this email already exists. Sign in with your Splitzy password, then connect Google in Account settings.",
  google_link_mismatch:
    "Choose the Google account with the same email as your Splitzy account.",
  google_link_conflict:
    "This Google account is already connected to a Splitzy account.",
  google_session_changed:
    "Your Splitzy session changed. Sign in again, then reconnect Google.",
};
export function GoogleMark() {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 48 48"
      aria-hidden="true"
      focusable="false"
    >
      <path
        fill="#EA4335"
        d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5Z"
      />
      <path
        fill="#4285F4"
        d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6C44.4 38.05 46.98 31.9 46.98 24.55Z"
      />
      <path
        fill="#FBBC05"
        d="M10.53 28.59A14.41 14.41 0 0 1 9.75 24c0-1.59.27-3.13.77-4.59l-7.98-6.19A23.87 23.87 0 0 0 0 24c0 3.87.93 7.53 2.56 10.78l7.97-6.19Z"
      />
      <path
        fill="#34A853"
        d="M24 48c6.48 0 11.93-2.13 15.91-5.8l-7.73-6c-2.15 1.45-4.92 2.3-8.18 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48Z"
      />
    </svg>
  );
}
async function startGoogle(
  returnTo: string,
  password?: string,
  entryPath?: "/register" | "/login",
) {
  const result = await api<{ authorizationUrl: string }>(
    password === undefined ? "/auth/google/start" : "/auth/google/link",
    {
      method: "POST",
      body: json({ returnTo, password, entryPath }),
    },
  );
  const destination = new URL(result.authorizationUrl);
  if (
    destination.origin !== "https://accounts.google.com" ||
    destination.pathname !== "/o/oauth2/v2/auth"
  )
    throw new Error(
      "Google sign-in returned an unexpected destination. Please try again.",
    );
  window.location.assign(destination.href);
}
export function GoogleSignIn({
  returnTo,
  registering,
}: {
  returnTo: string;
  registering: boolean;
}) {
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  async function signIn() {
    setBusy(true);
    setError("");
    try {
      await startGoogle(
        returnTo,
        undefined,
        registering ? "/register" : "/login",
      );
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }
  return (
    <div className="google-signin">
      <Button
        type="button"
        variant="outline"
        className="full-width google-button"
        disabled={busy}
        onClick={signIn}
      >
        <GoogleMark />
        {busy ? "Opening Google…" : "Continue with Google"}
      </Button>
      {error && (
        <p role="alert" className="form-error">
          {error}
        </p>
      )}
      <div className="demo-separator google-separator">
        <span>or use your email</span>
      </div>
    </div>
  );
}
export function GooglePasswordConfirmation() {
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [restart, setRestart] = useState(false);

  async function complete(confirm: boolean) {
    setBusy(true);
    setError("");
    try {
      if (confirm) {
        const result = await api<{ returnTo: string }>(
          "/auth/google/confirm-existing",
          {
            method: "POST",
            body: json({ password }),
          },
          false,
        );
        window.location.replace(result.returnTo);
      } else {
        await api("/auth/google/cancel-existing", { method: "POST" }, false);
        const url = new URL(window.location.href);
        url.searchParams.delete("oauth");
        window.location.replace(url.href);
      }
    } catch (reason) {
      setError((reason as Error).message);
      if (reason instanceof ApiError && [409, 410].includes(reason.status))
        setRestart(true);
      setBusy(false);
    } finally {
      setPassword("");
    }
  }

  return (
    <form
      className="stack-form"
      onSubmit={(event) => {
        event.preventDefault();
        if (!busy && !restart) void complete(true);
      }}
    >
      <p className="form-hint">
        This email already has a Splitzy account. Confirm your password to
        connect Google and open your account.
      </p>
      {!restart && (
        <label>
          Confirm your Splitzy password
          <input
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            maxLength={72}
            required
            disabled={busy}
          />
        </label>
      )}
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      {!restart && (
        <Button disabled={busy || !password}>Connect Google and sign in</Button>
      )}
      <Button
        type="button"
        variant="outline"
        disabled={busy}
        onClick={() => void complete(false)}
      >
        {restart ? "Back to sign-in" : "Cancel"}
      </Button>
    </form>
  );
}

export function AccountSettings({
  user,
  googleEnabled,
  whatsappEnabled,
  returnTo,
}: {
  user: User;
  googleEnabled: boolean;
  whatsappEnabled?: boolean;
  returnTo: string;
}) {
  const [providers, setProviders] = useState<AuthProviders | null>(null),
    [password, setPassword] = useState(""),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    api<AuthProviders>("/auth/providers")
      .then((value) => {
        if (live) setProviders(value);
      })
      .catch((e) => {
        if (live) setError((e as Error).message);
      });
    return () => {
      live = false;
    };
  }, []);
  async function connect(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      await startGoogle(returnTo, password);
    } catch (e) {
      setError((e as Error).message);
      setPassword("");
      setBusy(false);
    }
  }
  return (
    <div className="stack-form">
      <AppearanceSelector />
      {whatsappEnabled && <WhatsAppAuth link />}
      <div className="account-identity">
        <strong>{user.name}</strong>
        {user.email && <span>{user.email}</span>}
      </div>
      {!providers && !error && (
        <p role="status" className="muted">
          Loading sign-in methods…
        </p>
      )}
      {providers && (
        <>
          <div className="provider-row">
            <div>
              <strong>Email and password</strong>
              <p>
                {providers.password
                  ? "Your existing password stays available."
                  : "This account uses Google sign-in."}
              </p>
            </div>
            <span className="role-label">
              {providers.password ? "Available" : "Not set"}
            </span>
          </div>
          <div className="provider-row">
            <div>
              <strong className="provider-name">
                <GoogleMark />
                Google
              </strong>
              <p>
                {providers.google
                  ? "Connected to this Splitzy account."
                  : googleEnabled
                    ? "Connect the Google account with this same email."
                    : "Google sign-in has not been configured yet."}
              </p>
            </div>
            <span className="role-label">
              {providers.google ? "Connected" : "Not connected"}
            </span>
          </div>
          {googleEnabled && !providers.google && providers.password && (
            <form className="stack-form" onSubmit={connect}>
              <label>
                Confirm your Splitzy password
                <input
                  type="password"
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                  maxLength={72}
                />
              </label>
              <p className="form-hint">
                We’ll ask Google to verify your identity. Your groups, expenses,
                and balances stay with this account.
              </p>
              <Button
                type="submit"
                variant="outline"
                className="google-button"
                disabled={busy || !password}
              >
                <GoogleMark />
                {busy ? "Opening Google…" : "Connect Google"}
              </Button>
            </form>
          )}
        </>
      )}
      <McpTokens />
      {error && (
        <p role="alert" className="form-error">
          {error}
        </p>
      )}
    </div>
  );
}
