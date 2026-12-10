import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import mongoose from "mongoose";
import request from "supertest";
import {
  connect,
  disconnect,
  databaseOwnership,
  databaseErrorMessage,
  requireDatabaseUri,
  inspectDatabase,
  UserModel,
} from "../packages/application/src/index";
import { serverConfig } from "../apps/api/src/config";
import { createApp } from "../apps/api/src/app";
let repl: MongoMemoryReplSet;
const secret = "test-secret-with-more-than-thirty-two-characters";
beforeAll(async () => {
  repl = await MongoMemoryReplSet.create({
    binary: { version: "8.0.17" },
    replSet: { count: 1, storageEngine: "wiredTiger" },
  });
});
afterEach(async () => {
  await disconnect();
});
afterAll(async () => {
  if (repl) await repl.stop();
});
describe("database configuration and safe initialization", () => {
  it("requires an explicit named database and never echoes credentials", () => {
    expect(() => requireDatabaseUri({})).toThrow("Set MONGODB_URI");
    for (const uri of [
      "https://example.com/splitzy",
      "mongodb+srv://<user>:<pass>@host/splitzy",
      "mongodb://127.0.0.1",
      "mongodb://127.0.0.1/admin",
    ])
      expect(() => requireDatabaseUri({ MONGODB_URI: uri })).toThrow();
    const uri =
      "mongodb+srv://user:encoded%40password@cluster.example.test/splitzy?retryWrites=true&w=majority";
    expect(requireDatabaseUri({ MONGODB_URI: uri })).toBe(uri);
    expect(databaseErrorMessage(new Error(uri))).not.toContain("encoded");
    expect(databaseErrorMessage({ code: 18, message: uri })).toContain(
      "authentication failed",
    );
    expect(databaseErrorMessage({ code: 20 })).toContain("transactions");
  });
  it("requires a strong secret and keeps demo mode explicit", () => {
    const env = {
      MONGODB_URI: "mongodb://127.0.0.1/splitzy",
      JWT_SECRET: secret,
    };
    expect(serverConfig(env).demoMode).toBe(false);
    expect(() =>
      serverConfig({
        ...env,
        MONGODB_URI: "mongodb+srv://user:password@cluster.example.test/splitzy",
        DEMO_MODE: "true",
      }),
    ).toThrow("restricted to a local");
    expect(() => serverConfig({ ...env, JWT_SECRET: "short" })).toThrow(
      "JWT_SECRET",
    );
    expect(() => serverConfig({ ...env, DEMO_MODE: "yes" })).toThrow(
      "DEMO_MODE",
    );
    expect(() =>
      serverConfig({ ...env, DEMO_MODE: "true", NODE_ENV: "production" }),
    ).toThrow("production");
  });
  it("checks an empty database without creating collections or application records", async () => {
    const uri = repl.getUri("readonly_check");
    const result = await inspectDatabase(uri);
    expect(result.connection).toBe("ok");
    expect(result.transactions).toBe("ok");
    expect(result.initialization).toBe("pending");
    expect(result.indexes.status).toBe("pending");
    const c = await mongoose
      .createConnection(uri, { autoCreate: false, autoIndex: false })
      .asPromise();
    try {
      expect(
        await c.db!.listCollections({}, { nameOnly: true }).toArray(),
      ).toEqual([]);
    } finally {
      await c.close();
    }
  });
  it("initializes indexes and retains users through a reconnect", async () => {
    const uri = repl.getUri("persistent_users");
    await connect(uri, { requireFreshDatabase: true });
    const app = createApp(secret);
    const registered = await request(app).post("/api/v1/auth/register").send({
      name: "Atlas Verification",
      email: "atlas-check@example.test",
      password: "CorrectHorse123!",
    });
    expect(registered.status).toBe(201);
    expect(registered.body.passwordHash).toBeUndefined();
    const stored = await UserModel.findOne({
      email: "atlas-check@example.test",
    }).select("+passwordHash");
    expect(stored.passwordHash).toMatch(/^\$2/);
    expect(stored.passwordHash).not.toBe("CorrectHorse123!");
    expect((await inspectDatabase(uri)).indexes.status).toBe("ok");
    await disconnect();
    await connect(uri, { requireFreshDatabase: true });
    expect(
      await UserModel.countDocuments({ email: "atlas-check@example.test" }),
    ).toBe(1);
    expect(await databaseOwnership(mongoose.connection)).toBe("initialized");
    const login = await request(createApp(secret))
      .post("/api/v1/auth/login")
      .send({
        email: "atlas-check@example.test",
        password: "CorrectHorse123!",
      });
    expect(login.status).toBe(200);
    expect(login.body.id).toBe(registered.body.id);
  });
  it("refuses a nonempty foreign database without changing records or inserting a marker", async () => {
    const uri = repl.getUri("foreign_data");
    const external = await mongoose
      .createConnection(uri, { autoCreate: false, autoIndex: false })
      .asPromise();
    try {
      await external
        .db!.collection("notes")
        .insertOne({ title: "Keep this record" });
      await expect(
        connect(uri, { requireFreshDatabase: true }),
      ).rejects.toThrow("already contains records");
      expect(await external.db!.collection("notes").countDocuments({})).toBe(1);
      expect(
        await external.db!.collection("splitzy_metadata").countDocuments({}),
      ).toBe(0);
    } finally {
      await external.close();
    }
  });
  it("reports missing indexes without repairing or writing them", async () => {
    const uri = repl.getUri("missing_index");
    await connect(uri, { requireFreshDatabase: true });
    await UserModel.collection.dropIndex("email_1");
    const report = await inspectDatabase(uri);
    expect(report.indexes.status).toBe("missing");
    expect(report.indexes.missing).toContain("users:email");
    expect(
      (await UserModel.collection.indexes()).some((i) => i.name === "email_1"),
    ).toBe(false);
  });
  it("exposes only the public demo flag and tracks database readiness", async () => {
    const app = createApp(secret);
    expect((await request(app).get("/health")).status).toBe(200);
    const ping = await request(app).get("/ping");
    expect(ping.status).toBe(200);
    expect(ping.body.ok).toBe(true);
    expect(ping.headers["cache-control"]).toBe("no-store");
    expect((await request(app).get("/health/ready")).status).toBe(503);
    expect((await request(app).get("/api/v1/config")).body).toEqual({
      demoMode: false,
      googleAuthEnabled: false,
    });
    expect(
      (
        await request(createApp(secret, undefined, { demoMode: true })).get(
          "/api/v1/config",
        )
      ).body,
    ).toEqual({ demoMode: true, googleAuthEnabled: false });
    await connect(repl.getUri("readiness"));
    expect((await request(app).get("/health/ready")).status).toBe(200);
    await disconnect();
    expect((await request(app).get("/health/ready")).status).toBe(503);
  });
  it("fails an unreachable connection within a bounded timeout without leaking credentials", async () => {
    await expect(
      connect("mongodb://private-user:private-password@127.0.0.1:1/splitzy", {
        connectionOptions: {
          serverSelectionTimeoutMS: 300,
          connectTimeoutMS: 300,
        },
      }),
    ).rejects.toThrow("MongoDB");
    expect(mongoose.connection.readyState).toBe(0);
  });
});
