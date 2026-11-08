import { describe, expect, it } from "vitest";
import request from "supertest";
import { allowedAppOrigins, normalizeAppOrigin } from "../apps/api/src/origin";
import { createApp } from "../apps/api/src/app";
const secret = "origin-test-secret-at-least-thirty-two-characters";
describe("request origin protection", () => {
  it("allows loopback host aliases only with the configured scheme and port", () => {
    const allowed = allowedAppOrigins("http://localhost:3100", true);
    expect([...allowed].sort()).toEqual(
      [
        "http://localhost:3100",
        "http://127.0.0.1:3100",
        "http://[::1]:3100",
      ].sort(),
    );
    for (const origin of [
      "http://localhost:3000",
      "https://localhost:3100",
      "http://localhost.evil.test:3100",
      "http://127.0.0.1.evil.test:3100",
      "https://untrusted.test",
      "null",
    ])
      expect(allowed.has(origin)).toBe(false);
  });
  it("supports a configured IPv4 loopback address and normalizes trailing slashes", () => {
    expect(
      allowedAppOrigins("http://127.0.0.1:3100/", true).has(
        "http://localhost:3100",
      ),
    ).toBe(true);
    expect(normalizeAppOrigin(" https://splitzy.example.test/ ")).toBe(
      "https://splitzy.example.test",
    );
  });
  it("keeps strict mode limited to the exact configured origin", () => {
    expect([...allowedAppOrigins("http://localhost:3100", false)]).toEqual([
      "http://localhost:3100",
    ]);
    expect([
      ...allowedAppOrigins("https://splitzy.example.test", true),
    ]).toEqual(["https://splitzy.example.test"]);
  });
  it.each([
    "null",
    "ftp://localhost:3100",
    "https://user:secret@example.test",
    "https://example.test/path",
    "https://example.test?query=1",
    "https://example.test#fragment",
  ])(
    "rejects invalid origin configuration without echoing its value: %s",
    (value) => {
      expect(() => normalizeAppOrigin(value)).toThrow("APP_ORIGIN must be");
    },
  );
  it("lets both local browser addresses reach registration validation, while rejecting other origins", async () => {
    const app = createApp(secret);
    for (const origin of [
      "http://localhost:3100",
      "http://127.0.0.1:3100",
      "http://[::1]:3100",
    ])
      expect(
        (
          await request(app)
            .post("/api/v1/auth/register")
            .set("Origin", origin)
            .send({})
        ).status,
      ).toBe(400);
    for (const origin of [
      "http://localhost:3000",
      "https://untrusted.test",
      "null",
    ])
      expect(
        (
          await request(app)
            .post("/api/v1/auth/register")
            .set("Origin", origin)
            .set("X-Forwarded-Host", "localhost:3100")
            .send({})
        ).status,
      ).toBe(403);
  });
  it("preserves exact-origin enforcement when local aliases are disabled", async () => {
    const app = createApp(secret, "http://localhost:3100", {
      allowLoopbackAliases: false,
    });
    expect(
      (
        await request(app)
          .post("/api/v1/auth/register")
          .set("Origin", "http://localhost:3100")
          .send({})
      ).status,
    ).toBe(400);
    expect(
      (
        await request(app)
          .post("/api/v1/auth/register")
          .set("Origin", "http://127.0.0.1:3100")
          .send({})
      ).status,
    ).toBe(403);
  });
});
