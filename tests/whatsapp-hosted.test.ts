import mongoose from "mongoose";
import request from "supertest";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { connect, disconnect } from "../packages/application/src";
import { createApp } from "../apps/api/src/app";
import { serverConfig } from "../apps/api/src/config";
import { startHostedWhatsApp } from "../apps/api/src/whatsapp-hosted";
import { whatsappMongoAuth } from "../apps/whatsapp/src/mongo-auth";
import { listenForWhatsApp } from "../apps/whatsapp/src/listener";

vi.mock("../apps/whatsapp/src/listener", () => ({
  listenForWhatsApp: vi.fn(),
}));

let mongo: MongoMemoryReplSet;
const encryptionKey = Buffer.alloc(32, 1);
const pairingToken = "2".repeat(64);
const secret = "test-session-secret-more-than-32-characters";
const origin = "https://splitzy.example";

beforeAll(async () => {
  mongo = await MongoMemoryReplSet.create({
    binary: { version: "8.0.17" },
    replSet: { count: 1 },
  });
  await connect(mongo.getUri("whatsapp_hosted_test"));
});
afterAll(async () => {
  await disconnect();
  await mongo?.stop();
});

it("preserves encrypted credentials across workers and rejects stale session writes", async () => {
  const db = mongoose.connection.db!;
  const from = whatsappMongoAuth(db, encryptionKey);
  const to = whatsappMongoAuth(db, encryptionKey);
  expect(await from.acquire()).toBe(true);
  const first = await from.load();
  const expected = {
    public: Buffer.from("test-public-key"),
    private: Buffer.from("test-private-key"),
  };
  await first.state.keys.set({ "pre-key": { "1": expected } });
  await first.saveCreds();
  expect(
    JSON.stringify(
      await db.collection("whatsapp_credentials").find().toArray(),
    ),
  ).not.toContain("test-private-key");
  expect(await to.acquire()).toBe(false);
  await db
    .collection("whatsapp_listener_leases")
    .updateOne({}, { $set: { expiresAt: new Date(0) } });
  expect(await to.acquire()).toBe(true);
  await from.release();
  await expect(first.saveCreds()).rejects.toThrow("no longer owns");
  const resumed = await to.load();
  expect(resumed.state.creds.noiseKey).toEqual(first.state.creds.noiseKey);
  expect(await resumed.state.keys.get("pre-key", ["1"])).toEqual({
    "1": expected,
  });
  await resumed.state.keys.set({ "pre-key": { "1": null } });
  expect(await resumed.state.keys.get("pre-key", ["1"])).toEqual({});
  await to.clear();
  await to.release();
});

it("requires two independent secrets before enabling hosted pairing", () => {
  const env = {
    NODE_ENV: "production",
    APP_ORIGIN: origin,
    DEMO_MODE: "false",
    SPLITZY_WHATSAPP: "true",
    JWT_SECRET: secret,
    MONGODB_URI: mongo.getUri("whatsapp_hosted_test"),
  };
  expect(() => serverConfig(env)).toThrow(
    "WHATSAPP_SESSION_KEY and WHATSAPP_PAIRING_TOKEN",
  );
  expect(() =>
    serverConfig({
      ...env,
      WHATSAPP_SESSION_KEY: pairingToken,
      WHATSAPP_PAIRING_TOKEN: pairingToken,
    }),
  ).toThrow("two distinct");
  expect(
    serverConfig({
      ...env,
      WHATSAPP_SESSION_KEY: encryptionKey.toString("hex"),
      WHATSAPP_PAIRING_TOKEN: pairingToken,
    }).hostedWhatsApp?.encryptionKey,
  ).toEqual(encryptionKey);
});

it("requires operator authentication for QR access and exposes the bot once connected", async () => {
  vi.mocked(listenForWhatsApp).mockImplementation(async (options) => {
    options.onQr("synthetic QR");
    return { sendText: vi.fn(), stop: vi.fn() };
  });
  const hosted = startHostedWhatsApp(
    origin,
    secret,
    encryptionKey,
    pairingToken,
  );
  const app = createApp(secret, origin, {
    whatsappNumber: hosted.number,
    whatsappPairing: hosted.pairing,
  });
  const pair = "/ops/whatsapp/pair";
  try {
    await vi.waitFor(() => expect(listenForWhatsApp).toHaveBeenCalledTimes(1));
    const denied = await request(app)
      .get(pair)
      .auth("splitzy", "bad")
      .expect(401);
    expect(denied.text).not.toContain("<svg");
    const qr = await request(app)
      .get(pair)
      .auth("splitzy", pairingToken)
      .expect(200);
    expect(qr.headers["cache-control"]).toBe("no-store");
    expect(qr.text).toContain("<svg");
    vi.mocked(listenForWhatsApp).mock.lastCall![0].onConnection("911111111111");
    const connected = await request(app)
      .get(pair)
      .auth("splitzy", pairingToken)
      .expect(200);
    expect(connected.text).toContain("Connected");
    expect(connected.text).not.toContain("<svg");
    const config = await request(app).get("/api/v1/config").expect(200);
    expect(config.body.whatsappNumber).toBe("911111111111");
  } finally {
    await hosted.stop();
  }
});
