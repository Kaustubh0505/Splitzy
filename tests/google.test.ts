import {
  beforeAll,
  afterAll,
  beforeEach,
  afterEach,
  describe,
  it,
  expect,
  vi,
} from "vitest";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import request from "supertest";
import { generateKeyPairSync, sign } from "node:crypto";
import {
  connect,
  disconnect,
  models,
  UserModel,
  SessionModel,
  OAuthAttemptModel,
  GoogleConfirmationModel,
  hash,
  plain,
} from "../packages/application/src/index";
import { createApp } from "../apps/api/src/app";
import { googleConfig } from "../apps/api/src/google-config";
import {
  GoogleAuthError,
  createGoogleProvider,
  googleTokenClient,
  verifyGoogleIdentity,
  type GoogleIdentity,
} from "../apps/api/src/google-provider";
const secret = "google-test-secret-more-than-thirty-two-characters";
const clientId = "splitzy-test.apps.googleusercontent.com";
const cfg = googleConfig(
  {
    GOOGLE_CLIENT_ID: clientId,
    GOOGLE_CLIENT_SECRET: "test-client-secret",
    GOOGLE_REDIRECT_URI: "http://localhost:3100/api/v1/auth/google/callback",
  },
  "http://localhost:3100",
)!;
let repl: MongoMemoryReplSet;
let app: ReturnType<typeof createApp>;
const identity = {
  sub: "google-sub-one",
  email: "google@example.test",
  name: "Google Member",
};
let identities: Record<string, GoogleIdentity>;
let exchange = vi.fn();
beforeAll(async () => {
  repl = await MongoMemoryReplSet.create({
    binary: { version: "8.0.17" },
    replSet: { count: 1, storageEngine: "wiredTiger" },
  });
  await connect(repl.getUri("google_auth_tests"));
});
beforeEach(async () => {
  for (const model of models) await model.deleteMany({});
  identities = { success: { ...identity } };
  exchange = vi.fn(async (input: { code: string }) => {
    if (!identities[input.code])
      throw new GoogleAuthError("google_unavailable");
    return identities[input.code];
  });
  app = createApp(secret, "http://localhost:3100", {
    google: cfg,
    googleProvider: {
      authorizationUrl: createGoogleProvider(cfg).authorizationUrl,
      exchange,
    },
  });
});
afterEach(() => vi.restoreAllMocks());
afterAll(async () => {
  await disconnect();
  if (repl) await repl.stop();
});
const agent = () => request.agent(app);
async function start(
  a: ReturnType<typeof agent>,
  returnTo = "/",
  origin = "http://localhost:3100",
  link = false,
  password = "CorrectHorse123!",
  entryPath?: "/login" | "/register",
) {
  const response = await a
    .post("/api/v1/auth/google/" + (link ? "link" : "start"))
    .set("Origin", origin)
    .send({ returnTo, entryPath, ...(link ? { password } : {}) });
  expect(response.status).toBe(200);
  const url = new URL(response.body.authorizationUrl);
  const cookie = (response.headers["set-cookie"] as unknown as string[])
    .find((c) => c.startsWith("splitzy_google_"))!
    .split(";")[0];
  return { url, state: url.searchParams.get("state")!, cookie };
}
async function callback(
  a: ReturnType<typeof agent>,
  state: string,
  code = "success",
) {
  return a.get("/api/v1/auth/google/callback").query({ state, code });
}
async function register(a: ReturnType<typeof agent>, email = identity.email) {
  const r = await a
    .post("/api/v1/auth/register")
    .send({ name: "Password Member", email, password: "CorrectHorse123!" });
  expect(r.status).toBe(201);
  return r.body.id as string;
}
const confirmPath = "/api/v1/auth/google/confirm-existing";
const testOrigin = "http://localhost:3100";
const correctPassword = "CorrectHorse123!";
const confirm = (a: ReturnType<typeof agent>, password = correctPassword) =>
  a.post(confirmPath).set("Origin", testOrigin).send({ password });

async function collision(
  a: ReturnType<typeof agent>,
  returnTo = "/",
  entryPath?: "/login" | "/register",
) {
  const flow = await start(
    a,
    returnTo,
    testOrigin,
    false,
    correctPassword,
    entryPath,
  );
  const response = await callback(a, flow.state);
  expect(response.headers.location).toBe(
    testOrigin + (entryPath ?? "/login") + "?oauth=google_confirm_existing",
  );
  return (response.headers["set-cookie"] as unknown as string[])
    .find((c) => c.startsWith("splitzy_google_confirm="))!
    .split(";")[0];
}

describe("Google OAuth routes and account identity", () => {
  it("starts a browser-bound PKCE request with only basic identity scopes", async () => {
    const a = agent(),
      flow = await start(a, "/join?token=" + "a".repeat(64));
    expect(flow.url.origin).toBe("https://accounts.google.com");
    expect(flow.url.searchParams.get("scope")).toBe("openid email profile");
    expect(flow.url.searchParams.get("access_type")).toBe("online");
    expect(flow.url.searchParams.get("code_challenge_method")).toBe("S256");
    const stored = await OAuthAttemptModel.findOne({
      stateHash: hash(flow.state),
    }).select("+verifier +nonceHash");
    expect(stored).toBeTruthy();
    expect(stored.nonceHash).toBe(hash(flow.url.searchParams.get("nonce")!));
    const { createHash } = await import("node:crypto");
    expect(flow.url.searchParams.get("code_challenge")).toBe(
      createHash("sha256").update(stored.verifier).digest("base64url"),
    );
    expect(stored.expiresAt.getTime() - Date.now()).toBeGreaterThan(590000);
    expect(flow.cookie).not.toContain(stored.verifier);
  });
  it("creates a Google-only account, issues Splitzy cookies and keeps its ID on repeat login", async () => {
    const a = agent(),
      flow = await start(a);
    const done = await callback(a, flow.state);
    expect(done.status).toBe(303);
    expect(done.headers.location).toBe("http://localhost:3100/");
    const me = await a.get("/api/v1/auth/me");
    expect(me.status).toBe(200);
    expect(me.body.email).toBe(identity.email);
    expect(me.body.googleSub).toBeUndefined();
    expect(me.body.passwordHash).toBeUndefined();
    expect((await a.get("/api/v1/auth/providers")).body).toEqual({
      password: false,
      google: true,
    });
    const stored = await UserModel.findById(me.body.id).select(
      "+googleSub +passwordHash",
    );
    expect(stored.googleSub).toBe(identity.sub);
    expect(stored.passwordHash).toBeUndefined();
    expect(plain(stored).googleSub).toBeUndefined();
    expect(
      (
        await a
          .post("/api/v1/auth/login")
          .send({ email: identity.email, password: "WrongPassword123!" })
      ).status,
    ).toBe(401);
    expect((await a.post("/api/v1/auth/refresh")).status).toBe(200);
    const b = agent(),
      second = await start(b);
    await callback(b, second.state);
    expect((await b.get("/api/v1/auth/me")).body.id).toBe(me.body.id);
    expect(await UserModel.countDocuments({})).toBe(1);
    await b.post("/api/v1/auth/logout");
    expect((await b.get("/api/v1/auth/me")).status).toBe(401);
  });
  it("does not merge matching emails automatically", async () => {
    const a = agent();
    const id = await register(a);
    await a.post("/api/v1/auth/logout");
    const flow = await start(a);
    const r = await callback(a, flow.state);
    expect(r.headers.location).toBe(
      "http://localhost:3100/login?oauth=google_confirm_existing",
    );
    expect(await UserModel.countDocuments({})).toBe(1);
    expect(
      (await UserModel.findById(id).select("+googleSub")).googleSub,
    ).toBeUndefined();
    expect((await a.get("/api/v1/auth/me")).status).toBe(401);
  });
  it.each(["/login", "/register"] as const)(
    "opens the original account from %s after password confirmation",
    async (entryPath) => {
      const owner = agent();
      const id = await register(owner);
      const group = await owner
        .post("/api/v1/groups")
        .set("Idempotency-Key", crypto.randomUUID())
        .send({ name: "Existing trip" });
      expect(group.status).toBe(201);
      const groupPath = `/api/v1/groups/${group.body.id}`;
      const expense = await owner
        .post(groupPath + "/expenses")
        .set("Idempotency-Key", crypto.randomUUID())
        .send({
          description: "Dinner",
          amount: 50000,
          paidBy: id,
          date: "2026-11-30",
          category: "Food",
          parts: [
            {
              label: "Dinner",
              amount: 50000,
              splitType: "EQUAL",
              participants: [id],
            },
          ],
        });
      expect(expense.status).toBe(201);
      const originalLedger = (await owner.get(groupPath)).body;
      const browser = agent();
      const destination =
        entryPath === "/register" ? "/join?token=" + "a".repeat(64) : "/";
      const cookie = await collision(browser, destination, entryPath);
      expect((await confirm(agent())).status).toBe(410);
      expect((await confirm(browser, "wrong")).status).toBe(401);
      expect((await browser.get("/api/v1/auth/me")).status).toBe(401);
      expect((await confirm(browser)).body).toEqual({ returnTo: destination });
      expect((await browser.get("/api/v1/auth/me")).body.id).toBe(id);
      expect((await browser.get("/api/v1/groups")).body).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ id: group.body.id }),
        ]),
      );
      const ledger = await browser.get(groupPath);
      expect(ledger.status).toBe(200);
      expect(ledger.body.expenses).toEqual(originalLedger.expenses);
      expect(ledger.body.balances).toEqual(originalLedger.balances);
      expect(
        (
          await request(app)
            .post(confirmPath)
            .set("Origin", testOrigin)
            .set("Cookie", cookie)
            .send({ password: correctPassword })
        ).status,
      ).toBe(410);
      const repeat = agent();
      const flow = await start(repeat);
      expect((await callback(repeat, flow.state)).headers.location).toBe(
        testOrigin + "/",
      );
      expect((await repeat.get("/api/v1/auth/me")).body.id).toBe(id);
      expect(await UserModel.countDocuments()).toBe(1);
    },
  );

  it.each(["expiry", "cancel"] as const)(
    "rejects the browser challenge after %s",
    async (reason) => {
      const id = await register(agent());
      const browser = agent();
      const cookie = await collision(browser);
      if (reason === "expiry")
        await GoogleConfirmationModel.updateOne(
          { actorId: id },
          { $set: { expiresAt: new Date(0) } },
        );
      else
        expect(
          (
            await browser
              .post("/api/v1/auth/google/cancel-existing")
              .set("Origin", testOrigin)
          ).status,
        ).toBe(204);
      expect(
        (
          await request(app)
            .post(confirmPath)
            .set("Origin", testOrigin)
            .set("Cookie", cookie)
            .send({ password: correctPassword })
        ).status,
      ).toBe(410);
      expect(
        (await UserModel.findById(id).select("+googleSub")).googleSub,
      ).toBeUndefined();
    },
  );

  it("rejects origin mismatches and lets only one concurrent confirmation succeed", async () => {
    await register(agent());
    const cookie = await collision(agent());
    const submit = (origin = testOrigin) =>
      request(app)
        .post(confirmPath)
        .set("Origin", origin)
        .set("Cookie", cookie)
        .send({ password: correctPassword });
    expect((await submit("http://127.0.0.1:3100")).status).toBe(410);
    const results = await Promise.all([submit(), submit()]);
    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
    expect([409, 410]).toContain(results.find((r) => r.status !== 200)?.status);
  });

  it("preserves a different Google identity connected after the challenge started", async () => {
    const id = await register(agent());
    const browser = agent();
    await collision(browser);
    await UserModel.updateOne(
      { _id: id },
      { $set: { googleSub: "different-subject" } },
    );
    expect((await confirm(browser)).status).toBe(409);
    expect((await browser.get("/api/v1/auth/me")).status).toBe(401);
    expect((await UserModel.findById(id).select("+googleSub")).googleSub).toBe(
      "different-subject",
    );
  });

  it("requires password confirmation before linking and preserves user/group identity", async () => {
    const a = agent();
    const id = await register(a);
    const g = await a
      .post("/api/v1/groups")
      .set("Idempotency-Key", crypto.randomUUID())
      .send({ name: "Existing trip" });
    expect(g.status).toBe(201);
    expect(
      (
        await a
          .post("/api/v1/auth/google/link")
          .set("Origin", "http://localhost:3100")
          .send({ password: "wrong" })
      ).status,
    ).toBe(401);
    const flow = await start(
      a,
      "/groups/" + g.body.id,
      "http://localhost:3100",
      true,
    );
    const done = await callback(a, flow.state);
    expect(done.headers.location).toBe(
      "http://localhost:3100/groups/" + g.body.id + "?oauth=google_linked",
    );
    expect((await a.get("/api/v1/auth/providers")).body).toEqual({
      password: true,
      google: true,
    });
    expect((await a.get("/api/v1/auth/me")).body.id).toBe(id);
    expect((await a.get("/api/v1/groups/" + g.body.id)).status).toBe(200);
    await a.post("/api/v1/auth/logout");
    const next = await start(a);
    await callback(a, next.state);
    expect((await a.get("/api/v1/auth/me")).body.id).toBe(id);
  });
  it("rejects linking a different email or an identity owned by another account", async () => {
    const a = agent();
    const id = await register(a);
    identities.wrong = { ...identity, email: "different@example.test" };
    const flow = await start(a, "/", "http://localhost:3100", true);
    expect((await callback(a, flow.state, "wrong")).headers.location).toContain(
      "oauth=google_link_mismatch",
    );
    await UserModel.create({
      name: "Other Google User",
      email: "other@example.test",
      googleSub: identity.sub,
    });
    const second = await start(a, "/", "http://localhost:3100", true);
    expect((await callback(a, second.state)).headers.location).toContain(
      "oauth=google_link_conflict",
    );
    expect(
      (await UserModel.findById(id).select("+googleSub")).googleSub,
    ).toBeUndefined();
  });
  it("rejects linking after logout or a new sign-in session", async () => {
    const a = agent();
    const id = await register(a);
    const flow = await start(a, "/", "http://localhost:3100", true);
    await a.post("/api/v1/auth/logout");
    await a
      .post("/api/v1/auth/login")
      .send({ email: identity.email, password: "CorrectHorse123!" });
    expect((await callback(a, flow.state)).headers.location).toContain(
      "oauth=google_session_changed",
    );
    expect(
      (await UserModel.findById(id).select("+googleSub")).googleSub,
    ).toBeUndefined();
  });
  it("accepts a refresh rotation within the same linking session family", async () => {
    const a = agent();
    await register(a);
    const flow = await start(a, "/", "http://localhost:3100", true);
    await a.post("/api/v1/auth/refresh");
    expect((await callback(a, flow.state)).headers.location).toContain(
      "oauth=google_linked",
    );
  });
  it("rejects missing, mismatched, expired and replayed state without issuing a session", async () => {
    const a = agent(),
      flow = await start(a);
    const foreign = agent();
    expect((await callback(foreign, flow.state)).headers.location).toContain(
      "oauth=google_expired",
    );
    expect(exchange).not.toHaveBeenCalled();
    expect(
      (await a.get("/api/v1/auth/google/callback").query({ code: "success" }))
        .headers.location,
    ).toContain("oauth=google_expired");
    await OAuthAttemptModel.updateOne(
      { stateHash: hash(flow.state) },
      { $set: { expiresAt: new Date(Date.now() - 1000) } },
    );
    expect((await callback(a, flow.state)).headers.location).toContain(
      "oauth=google_expired",
    );
    expect(await UserModel.countDocuments({})).toBe(0);
    const second = await start(a);
    await callback(a, second.state);
    const replay = await request(app)
      .get("/api/v1/auth/google/callback")
      .set("Cookie", second.cookie)
      .query({ state: second.state, code: "success" });
    expect(replay.headers.location).toContain("oauth=google_expired");
    expect(exchange).toHaveBeenCalledTimes(1);
  });
  it("handles cancellation and exchange failures with safe errors and no token leakage", async () => {
    const a = agent(),
      flow = await start(a);
    const denied = await a.get("/api/v1/auth/google/callback").query({
      state: flow.state,
      error: "access_denied",
      error_description: "private-provider-details",
    });
    expect(denied.headers.location).toContain("oauth=google_cancelled");
    expect(denied.headers.location).not.toContain("private-provider-details");
    expect(exchange).not.toHaveBeenCalled();
    const second = await start(a);
    const failed = await callback(
      a,
      second.state,
      "private-authorization-code",
    );
    expect(failed.headers.location).toContain("oauth=google_unavailable");
    expect(failed.headers.location).not.toContain("private-authorization-code");
    expect(await SessionModel.countDocuments({})).toBe(0);
  });
  it("uses a registered callback for each local address and preserves invitations", async () => {
    const a = agent(),
      flow = await start(
        a,
        "/join?token=" + "f".repeat(64),
        "http://127.0.0.1:3100",
      );
    expect(flow.url.searchParams.get("redirect_uri")).toBe(
      "http://127.0.0.1:3100/api/v1/auth/google/callback",
    );
    const done = await callback(a, flow.state);
    expect(done.headers.location).toBe(
      "http://127.0.0.1:3100/join?token=" + "f".repeat(64),
    );
    expect(exchange.mock.calls[0][0]).toMatchObject({
      redirectUri: "http://127.0.0.1:3100/api/v1/auth/google/callback",
    });
  });
  it("rejects external, malformed and unsupported return paths and origins", async () => {
    for (const returnTo of [
      "https://evil.test/",
      "//evil.test/",
      "/\\evil.test",
      "/groups/not-an-id",
      "/?next=https://evil.test",
      "/join?token=bad",
    ])
      expect(
        (
          await agent()
            .post("/api/v1/auth/google/start")
            .set("Origin", "http://localhost:3100")
            .send({ returnTo })
        ).status,
      ).toBe(400);
    expect(
      (
        await agent()
          .post("/api/v1/auth/google/start")
          .set("Origin", "https://evil.test")
          .send({})
      ).status,
    ).toBe(403);
    expect(
      (await agent().post("/api/v1/auth/google/start").send({})).status,
    ).toBe(400);
  });
  it("handles concurrent sign-ins without duplicate Google users", async () => {
    const a = agent(),
      b = agent(),
      one = await start(a),
      two = await start(b);
    const result = await Promise.all([
      callback(a, one.state),
      callback(b, two.state),
    ]);
    expect(result.map((r) => r.status)).toEqual([303, 303]);
    expect(await UserModel.countDocuments({})).toBe(1);
    expect((await a.get("/api/v1/auth/me")).body.id).toBe(
      (await b.get("/api/v1/auth/me")).body.id,
    );
  });
  it("disables Google cleanly without exposing configuration or affecting passwords", async () => {
    const disabled = createApp(secret);
    expect((await request(disabled).get("/api/v1/config")).body).toEqual({
      demoMode: false,
      googleAuthEnabled: false,
    });
    expect(
      (
        await request(disabled)
          .post("/api/v1/auth/google/start")
          .set("Origin", "http://localhost:3100")
          .send({})
      ).status,
    ).toBe(503);
    expect((await request(app).get("/api/v1/config")).body).toEqual({
      demoMode: false,
      googleAuthEnabled: true,
    });
    expect((await request(app).get("/api/v1/auth/providers")).status).toBe(401);
  });
});
describe("Google configuration", () => {
  it("allows disabled credentials and rejects partial or mismatched setup", () => {
    expect(
      googleConfig(
        { GOOGLE_REDIRECT_URI: cfg.redirectUri },
        "http://localhost:3100",
      ),
    ).toBeUndefined();
    expect(() =>
      googleConfig({ GOOGLE_CLIENT_ID: clientId }, "http://localhost:3100"),
    ).toThrow("both GOOGLE");
    expect(() =>
      googleConfig(
        {
          GOOGLE_CLIENT_ID: clientId,
          GOOGLE_CLIENT_SECRET: "secret",
          GOOGLE_REDIRECT_URI: "https://evil.test/api/v1/auth/google/callback",
        },
        "http://localhost:3100",
      ),
    ).toThrow("GOOGLE_REDIRECT_URI");
    const live = googleConfig(
      {
        GOOGLE_CLIENT_ID: clientId,
        GOOGLE_CLIENT_SECRET: "secret",
        GOOGLE_REDIRECT_URI:
          "https://splitzy.example.test/api/v1/auth/google/callback",
        NODE_ENV: "production",
      },
      "https://splitzy.example.test",
    )!;
    expect([...live.callbacks.keys()]).toEqual([
      "https://splitzy.example.test",
    ]);
  });
});
describe("real Google SDK ID token verification with mocked certificates", () => {
  const keys = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const wrong = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const nonce = "test-verification-nonce",
    nonceHash = hash(nonce);
  function token(patch: Record<string, unknown> = {}, badSignature = false) {
    const now = Math.floor(Date.now() / 1000);
    const payload = {
      iss: "https://accounts.google.com",
      aud: clientId,
      sub: "verified-sub",
      email: "Verified@Example.test",
      email_verified: true,
      name: "Verified User",
      nonce,
      iat: now - 10,
      exp: now + 3600,
      ...patch,
    };
    const encode = (obj: unknown) =>
      Buffer.from(JSON.stringify(obj)).toString("base64url");
    const data =
      encode({ alg: "RS256", kid: "test-key" }) + "." + encode(payload);
    return (
      data +
      "." +
      sign(
        "RSA-SHA256",
        Buffer.from(data),
        badSignature ? wrong.privateKey : keys.privateKey,
      ).toString("base64url")
    );
  }
  function verifier() {
    const client = googleTokenClient(cfg);
    vi.spyOn(client, "getFederatedSignonCertsAsync").mockResolvedValue({
      certs: {
        "test-key": keys.publicKey
          .export({ type: "spki", format: "pem" })
          .toString(),
      },
      format: "PEM" as Awaited<
        ReturnType<typeof client.getFederatedSignonCertsAsync>
      >["format"],
    });
    return client;
  }
  it("verifies signature and normalizes a valid Google identity", async () => {
    expect(
      await verifyGoogleIdentity(verifier(), token(), clientId, nonceHash),
    ).toEqual({
      sub: "verified-sub",
      email: "verified@example.test",
      name: "Verified User",
    });
  });
  it.each([
    "signature",
    "audience",
    "issuer",
    "expiry",
    "nonce",
    "missing-nonce",
    "email",
    "unverified",
    "subject",
  ])("rejects invalid %s claims", async (kind) => {
    const patch: Record<string, unknown> = {};
    if (kind === "audience") patch.aud = "other-client";
    if (kind === "issuer") patch.iss = "https://evil.test";
    if (kind === "expiry") {
      patch.iat = Math.floor(Date.now() / 1000) - 5000;
      patch.exp = Math.floor(Date.now() / 1000) - 1000;
    }
    if (kind === "nonce") patch.nonce = "wrong";
    if (kind === "missing-nonce") patch.nonce = undefined;
    if (kind === "email") patch.email = "not-an-email";
    if (kind === "unverified") patch.email_verified = false;
    if (kind === "subject") patch.sub = "";
    await expect(
      verifyGoogleIdentity(
        verifier(),
        token(patch, kind === "signature"),
        clientId,
        nonceHash,
      ),
    ).rejects.toMatchObject({ code: "google_invalid" });
  });
});
