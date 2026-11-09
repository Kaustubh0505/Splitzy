"use client";
import { useEffect, useState } from "react";
import { api, json } from "@/lib/api";
import { Button } from "./ui/button";
type Token = { id: string; name: string; scopes: string[]; expiresAt: string };
export function McpTokens() {
  const [tokens, setTokens] = useState<Token[]>([]),
    [name, setName] = useState("My MCP client"),
    [write, setWrite] = useState(false),
    [secret, setSecret] = useState(""),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  async function load() {
    setTokens(await api<Token[]>("/mcp/tokens"));
  }
  useEffect(() => {
    load().catch(() => setError("MCP connections could not be loaded."));
  }, []);
  async function create(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const result = await api<Token & { token: string }>("/mcp/tokens", {
        method: "POST",
        body: json({
          name,
          scopes: write ? ["read", "write"] : ["read"],
          days: 7,
        }),
      });
      setSecret(result.token);
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function revoke(id: string) {
    setBusy(true);
    try {
      await api("/mcp/tokens/" + id, { method: "DELETE" });
      await load();
      setSecret("");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="stack-form">
      <h3>MCP connections</h3>
      <p className="form-hint">
        Connect an external AI client to your groups. Tokens expire in seven
        days. Expense changes always need your review in Splitzy.
      </p>
      <form className="stack-form" onSubmit={create}>
        <label>
          Connection name
          <input
            required
            maxLength={60}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <label className="mcp-scope">
          <input
            type="checkbox"
            checked={write}
            onChange={(e) => setWrite(e.target.checked)}
          />{" "}
          Allow expense and payment proposals
        </label>
        <Button type="submit" disabled={busy || !name.trim()}>
          Create MCP token
        </Button>
      </form>
      {secret && (
        <div className="stack-form">
          <p>
            Copy this token now. It will not be shown again. Keep it private.
          </p>
          <label>
            New MCP token
            <input readOnly value={secret} type="password" autoComplete="off" />
          </label>
          <Button
            variant="outline"
            onClick={() => navigator.clipboard.writeText(secret)}
          >
            Copy token
          </Button>
          <Button variant="ghost" onClick={() => setSecret("")}>
            Hide token
          </Button>
        </div>
      )}
      {tokens.map((t) => (
        <div className="provider-row" key={t.id}>
          <div>
            <strong>{t.name}</strong>
            <p>
              {t.scopes.includes("write")
                ? "Read and propose changes"
                : "Read only"}{" "}
              · Expires {new Date(t.expiresAt).toLocaleDateString()}
            </p>
          </div>
          <Button
            disabled={busy}
            variant="outline"
            onClick={() => revoke(t.id)}
          >
            Revoke
          </Button>
        </div>
      ))}
      {error && <p className="form-error">{error}</p>}
    </section>
  );
}
