import { beforeAll, afterAll, describe, it, expect } from "vitest";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import mongoose from "mongoose";
import request from "supertest";
import {
  connect,
  AuditModel,
  ExpenseModel,
  OperationModel,
  InviteModel,
  mutate,
  GroupModel,
} from "../packages/application/src/index";
import { createApp } from "../apps/api/src/app";
let db: MongoMemoryReplSet;
let app: ReturnType<typeof createApp>;
const agents: ReturnType<typeof request.agent>[] = [];
const people: string[] = [];
let groupId = "";
let expenseId = "";
const key = () => crypto.randomUUID();
const get = () => agents[0].get("/api/v1/groups/" + groupId);
beforeAll(async () => {
  db = await MongoMemoryReplSet.create({
    binary: { version: "8.0.17" },
    replSet: { count: 1, storageEngine: "wiredTiger" },
  });
  await connect(db.getUri("splitzy_api_test"));
  app = createApp("splitzy-test-secret-at-least-thirty-two-characters");
  for (let i = 0; i < 4; i++) {
    const agent = request.agent(app);
    const r = await agent.post("/api/v1/auth/register").send({
      name: "Person " + i,
      email: `person${i}@example.test`,
      password: "CorrectHorse123!",
    });
    expect(r.status).toBe(201);
    people.push(r.body.id);
    agents.push(agent);
  }
  const g = await agents[0]
    .post("/api/v1/groups")
    .set("Idempotency-Key", key())
    .send({ name: "Test trip", kind: "Trip" });
  expect(g.status).toBe(201);
  groupId = g.body.id;
  for (const agent of agents.slice(1, 3)) {
    const i = await agents[0]
      .post(`/api/v1/groups/${groupId}/invitations`)
      .set("Idempotency-Key", key());
    const accepted = await agent
      .post("/api/v1/invitations/accept")
      .set("Idempotency-Key", key())
      .send({ token: i.body.token });
    expect(accepted.status).toBe(200);
  }
});
afterAll(async () => {
  await mongoose.disconnect();
  if (db) await db.stop();
});
describe("authenticated transactional API", () => {
  it("requires sign-in and blocks cross-group access", async () => {
    expect((await request(app).get("/api/v1/groups")).status).toBe(401);
    expect((await agents[3].get("/api/v1/groups/" + groupId)).status).toBe(404);
  });
  it("registers an account through the development IPv4 browser origin", async () => {
    const result = await request(app)
      .post("/api/v1/auth/register")
      .set("Origin", "http://127.0.0.1:3100")
      .send({
        name: "Loopback Browser",
        email: "loopback-browser@example.test",
        password: "CorrectHorse123!",
      });
    expect(result.status).toBe(201);
    expect(result.body.email).toBe("loopback-browser@example.test");
    expect(result.body.passwordHash).toBeUndefined();
  });
  it("sets HttpOnly credentials and rejects untrusted origins", async () => {
    const r = await request(app)
      .post("/api/v1/auth/login")
      .send({ email: "person0@example.test", password: "CorrectHorse123!" });
    expect(
      (r.headers["set-cookie"] as unknown as string[]).join(";"),
    ).toContain("HttpOnly");
    expect(
      (r.headers["set-cookie"] as unknown as string[]).join(";"),
    ).toContain("SameSite=Lax");
    expect(
      (
        await agents[0]
          .post("/api/v1/groups")
          .set("Origin", "https://untrusted.test")
          .set("Idempotency-Key", key())
          .send({ name: "Forbidden" })
      ).status,
    ).toBe(403);
  });
  it("creates once, conserves balances, and rejects mismatched idempotency keys", async () => {
    const data = {
      description: "Dinner",
      amount: 30000,
      paidBy: people[0],
      date: "2026-11-07",
      category: "Food",
      parts: [
        {
          label: "Food",
          amount: 30000,
          splitType: "EQUAL",
          participants: people.slice(0, 3),
        },
      ],
    };
    const k = key();
    const a = await agents[0]
      .post(`/api/v1/groups/${groupId}/expenses`)
      .set("Idempotency-Key", k)
      .send(data);
    expect(a.status).toBe(201);
    expenseId = a.body.id;
    const b = await agents[0]
      .post(`/api/v1/groups/${groupId}/expenses`)
      .set("Idempotency-Key", k)
      .send(data);
    expect(b.body.id).toBe(expenseId);
    expect(await ExpenseModel.countDocuments({ groupId })).toBe(1);
    expect(
      (
        await agents[0]
          .post(`/api/v1/groups/${groupId}/expenses`)
          .set("Idempotency-Key", k)
          .send({ ...data, description: "Other" })
      ).status,
    ).toBe(409);
    const d = await get();
    expect(
      Object.values(d.body.balances).reduce((s: any, v: any) => s + v, 0),
    ).toBe(0);
    expect(d.body.balances[people[0]]).toBe(20000);
  });
  it("rolls back invalid expenses and their audit events", async () => {
    const count = await AuditModel.countDocuments({ groupId });
    const r = await agents[0]
      .post(`/api/v1/groups/${groupId}/expenses`)
      .set("Idempotency-Key", key())
      .send({
        description: "Bad split",
        amount: 100,
        paidBy: people[0],
        date: "2026-11-07",
        category: "Food",
        parts: [
          {
            label: "Bad",
            amount: 99,
            splitType: "EQUAL",
            participants: people.slice(0, 3),
          },
        ],
      });
    expect(r.status).toBe(400);
    expect(await AuditModel.countDocuments({ groupId })).toBe(count);
    expect(await ExpenseModel.countDocuments({ groupId })).toBe(1);
  });
  it("rolls back all writes if a transaction fails after an audit insert", async () => {
    const k = key(),
      before = await AuditModel.countDocuments({ groupId });
    await expect(
      mutate(people[0], k, { fail: true }, async (session) => {
        await AuditModel.create(
          [
            {
              groupId,
              actorId: people[0],
              action: "test.rollback",
              entityId: groupId,
            },
          ],
          { session },
        );
        throw new Error("Injected failure");
      }),
    ).rejects.toThrow("Injected failure");
    expect(await AuditModel.countDocuments({ groupId })).toBe(before);
    expect(await OperationModel.countDocuments({ key: k })).toBe(0);
  });
  it("enforces edit permissions and rejects stale versions", async () => {
    expect(
      (
        await agents[1]
          .patch(`/api/v1/groups/${groupId}/expenses/${expenseId}`)
          .set("Idempotency-Key", key())
          .send({ version: 1, reverse: true })
      ).status,
    ).toBe(403);
    const d = (await get()).body.expenses[0];
    expect(
      (
        await agents[0]
          .patch(`/api/v1/groups/${groupId}/expenses/${expenseId}`)
          .set("Idempotency-Key", key())
          .send({ version: 1, expense: { ...d, description: "Dinner edited" } })
      ).status,
    ).toBe(200);
    expect(
      (
        await agents[0]
          .patch(`/api/v1/groups/${groupId}/expenses/${expenseId}`)
          .set("Idempotency-Key", key())
          .send({ version: 1, reverse: true })
      ).status,
    ).toBe(409);
  });
  it("allows the sender to record a payment and prevents overpayment", async () => {
    expect(
      (
        await agents[1]
          .post(`/api/v1/groups/${groupId}/settlements`)
          .set("Idempotency-Key", key())
          .send({ to: people[0], amount: 10001, date: "2026-11-07" })
      ).status,
    ).toBe(400);
    const k = key();
    const body = {
      to: people[0],
      amount: 10000,
      date: "2026-11-07",
      note: "Paid via UPI",
    };
    const a = await agents[1]
      .post(`/api/v1/groups/${groupId}/settlements`)
      .set("Idempotency-Key", k)
      .send(body);
    expect(a.status).toBe(201);
    const b = await agents[1]
      .post(`/api/v1/groups/${groupId}/settlements`)
      .set("Idempotency-Key", k)
      .send(body);
    expect(b.body.id).toBe(a.body.id);
    expect((await get()).body.balances[people[1]]).toBe(0);
  });
  it("serializes competing updates, preserving one winner", async () => {
    const e = (await get()).body.expenses[0];
    const results = await Promise.all(
      ["A", "B"].map((description) =>
        agents[0]
          .patch(`/api/v1/groups/${groupId}/expenses/${expenseId}`)
          .set("Idempotency-Key", key())
          .send({
            version: e.version,
            expense: {
              ...e,
              description,
              parts: e.parts,
            },
          }),
      ),
    );
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
  });
  it("prevents removing indebted members but preserves settled former members", async () => {
    expect(
      (
        await agents[0]
          .delete(`/api/v1/groups/${groupId}/members/${people[2]}`)
          .set("Idempotency-Key", key())
      ).status,
    ).toBe(409);
    expect(
      (
        await agents[0]
          .delete(`/api/v1/groups/${groupId}/members/${people[1]}`)
          .set("Idempotency-Key", key())
      ).status,
    ).toBe(200);
    const d = (await get()).body;
    expect(d.members.some((m: any) => m.id === people[1])).toBe(true);
    expect(d.group.members).not.toContain(people[1]);
  });
  it("revokes and expires invitations; limits management to owners", async () => {
    expect(
      (
        await agents[2]
          .post(`/api/v1/groups/${groupId}/invitations`)
          .set("Idempotency-Key", key())
      ).status,
    ).toBe(403);
    const i = await agents[0]
      .post(`/api/v1/groups/${groupId}/invitations`)
      .set("Idempotency-Key", key());
    await agents[0]
      .delete(`/api/v1/groups/${groupId}/invitations/${i.body.id}`)
      .set("Idempotency-Key", key());
    expect(
      (
        await agents[3]
          .post("/api/v1/invitations/accept")
          .set("Idempotency-Key", key())
          .send({ token: i.body.token })
      ).status,
    ).toBe(410);
    const expired = await agents[0]
      .post(`/api/v1/groups/${groupId}/invitations`)
      .set("Idempotency-Key", key());
    await InviteModel.updateOne(
      { _id: expired.body.id },
      { $set: { expiresAt: new Date(0) } },
    );
    expect(
      (
        await agents[3]
          .post("/api/v1/invitations/accept")
          .set("Idempotency-Key", key())
          .send({ token: expired.body.token })
      ).status,
    ).toBe(410);
  });
  it("archives without destroying history and blocks subsequent writes", async () => {
    const d = (await get()).body;
    const r = await agents[0]
      .patch("/api/v1/groups/" + groupId)
      .set("Idempotency-Key", key())
      .send({ version: d.group.version, archived: true });
    expect(r.status).toBe(200);
    expect(await GroupModel.countDocuments({ _id: groupId })).toBe(1);
    expect(
      (
        await agents[0]
          .post(`/api/v1/groups/${groupId}/invitations`)
          .set("Idempotency-Key", key())
      ).status,
    ).toBe(409);
    expect((await get()).body.expenses.length).toBe(1);
  });
  it("rotates refresh credentials, rejects reuse, and logs out", async () => {
    const a = request.agent(app);
    const login = await a
      .post("/api/v1/auth/login")
      .send({ email: "person3@example.test", password: "CorrectHorse123!" });
    const oldRefresh = (login.headers["set-cookie"] as unknown as string[])
      .find((c) => c.startsWith("splitzy_refresh="))!
      .split(";")[0];
    expect((await a.post("/api/v1/auth/refresh")).status).toBe(200);
    expect(
      (
        await request(app)
          .post("/api/v1/auth/refresh")
          .set("Cookie", oldRefresh)
      ).status,
    ).toBe(401);
    expect((await a.get("/api/v1/auth/me")).status).toBe(401);
    const b = request.agent(app);
    await b
      .post("/api/v1/auth/login")
      .send({ email: "person3@example.test", password: "CorrectHorse123!" });
    expect((await b.post("/api/v1/auth/logout")).status).toBe(200);
    expect((await b.get("/api/v1/auth/me")).status).toBe(401);
  });
});
