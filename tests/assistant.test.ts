import { beforeAll, afterAll, beforeEach, it, expect, vi } from "vitest";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import request from "supertest";
import {
  connect,
  disconnect,
  models,
  ExpenseModel,
  GroupModel,
  ConversationModel,
} from "../packages/application/src/index";
import { createApp } from "../apps/api/src/app";
let db: MongoMemoryReplSet;
let app: ReturnType<typeof createApp>,
  agent: ReturnType<typeof request.agent>,
  groupId: string,
  userId: string,
  conversation: any;
let output: any;
const planner = vi.fn(
  async (_messages: { role: string; content: string }[]) => output,
);
beforeAll(async () => {
  db = await MongoMemoryReplSet.create({
    binary: { version: "8.0.17" },
    replSet: { count: 1 },
  });
  await connect(db.getUri("assistant_tests"));
});
afterAll(async () => {
  await disconnect();
  await db.stop();
});
beforeEach(async () => {
  for (const m of models) await m.deleteMany({});
  planner.mockClear();
  app = createApp(
    "assistant-test-secret-over-thirty-two-characters",
    "http://localhost:3100",
    { assistantPlanner: planner },
  );
  agent = request.agent(app);
  const registered = await agent.post("/api/v1/auth/register").send({
    name: "Test Member",
    email: "assistant@example.test",
    password: "CorrectHorse123!",
  });
  userId = registered.body.id;
  const group = await agent
    .post("/api/v1/groups")
    .set("Idempotency-Key", "assistant-group")
    .send({ name: "Goa Trip" });
  groupId = group.body.id;
  conversation = (
    await agent.post("/api/v1/assistant/conversations").send({ groupId })
  ).body;
  output = {
    action: "create_expense",
    groupId,
    expense: {
      description: "Dinner",
      amount: 150001,
      currency: "INR",
      paidBy: userId,
      date: "2026-11-08",
      category: "Food",
      parts: [
        {
          label: "Dinner",
          amount: 150001,
          splitType: "EQUAL",
          participants: [userId],
        },
      ],
    },
  };
});
async function message(text = "Add dinner", version = 0) {
  return agent
    .post(`/api/v1/assistant/conversations/${conversation.id}/messages`)
    .send({ message: text, version, groupId });
}
async function decide(pendingId: string, confirm = true) {
  return agent
    .post(`/api/v1/assistant/conversations/${conversation.id}/decision`)
    .send({ pendingId, confirm, groupId });
}
it("previews deterministic shares, saves only after confirmation and deduplicates retries", async () => {
  const reply = await message();
  expect(reply.status).toBe(200);
  expect(reply.body.pending.shares[0].amount).toBe(150001);
  expect(await ExpenseModel.countDocuments()).toBe(0);
  expect((await decide(reply.body.pending.id)).status).toBe(200);
  expect((await decide(reply.body.pending.id)).status).toBe(200);
  expect(await ExpenseModel.countDocuments()).toBe(1);
});
it("persists follow-ups and pending proposals across app instances", async () => {
  output = { action: "clarify", question: "Who paid?" };
  expect((await message()).body.messages.at(-1).content).toBe("Who paid?");
  await message("I paid", 1);
  expect(
    planner.mock.calls[1][0].some((m: any) => m.content === "Who paid?"),
  ).toBe(true);
  expect(
    (await agent.get("/api/v1/assistant/latest?groupId=" + groupId)).body
      .messages,
  ).toHaveLength(4);
});
it("cancels without changing the ledger and rejects stale proposals", async () => {
  const reply = await message();
  expect((await decide(reply.body.pending.id, false)).status).toBe(200);
  expect((await decide(reply.body.pending.id)).status).toBe(409);
  expect(await ExpenseModel.countDocuments()).toBe(0);
});
it("revalidates membership on confirmation", async () => {
  const reply = await message();
  await GroupModel.updateOne({ _id: groupId }, { $set: { members: [] } });
  expect((await decide(reply.body.pending.id)).status).toBe(404);
  expect(await ExpenseModel.countDocuments()).toBe(0);
});
it("rejects expired proposals", async () => {
  const reply = await message();
  await ConversationModel.updateOne(
    { _id: conversation.id },
    { $set: { "pending.expiresAt": "2000-01-01T00:00:00Z" } },
  );
  expect((await decide(reply.body.pending.id)).status).toBe(409);
  expect(await ExpenseModel.countDocuments()).toBe(0);
});
it("rejects cross-user conversations and unauthenticated requests", async () => {
  expect(
    (
      await request(app).get(
        `/api/v1/assistant/conversations/${conversation.id}?groupId=${groupId}`,
      )
    ).status,
  ).toBe(401);
  const other = request.agent(app);
  await other.post("/api/v1/auth/register").send({
    name: "Other Member",
    email: "other@example.test",
    password: "CorrectHorse123!",
  });
  expect(
    (
      await other.get(
        `/api/v1/assistant/conversations/${conversation.id}?groupId=${groupId}`,
      )
    ).status,
  ).toBe(404);
});
it("rejects hallucinated tools, IDs and invalid financial allocations", async () => {
  output.action = "delete_all";
  expect((await message()).status).toBe(422);
  output = { action: "balances", groupId: "000000000000000000000000" };
  expect((await message()).status).toBe(403);
  expect(await ExpenseModel.countDocuments()).toBe(0);
});
it("uses version checks to prevent stale turns", async () => {
  output = { action: "clarify", question: "Which group?" };
  expect((await message()).status).toBe(200);
  expect((await message("stale", 0)).status).toBe(409);
});
it("returns ledger-grounded balances, search results and summaries", async () => {
  for (const action of ["balances", "expenses", "summary"]) {
    output = { action, groupId };
    const c = (
      await agent.get(
        `/api/v1/assistant/conversations/${conversation.id}?groupId=${groupId}`,
      )
    ).body;
    const reply = await message(action, c.version);
    expect(reply.status).toBe(200);
    expect(reply.body.pending).toBeNull();
    expect(reply.body.messages.at(-1).content).toContain("Goa Trip");
  }
});

it("requires a valid accessible group and excludes legacy conversations", async () => {
  expect(
    (await agent.post("/api/v1/assistant/conversations").send({})).status,
  ).toBe(400);
  expect(
    (
      await agent
        .post("/api/v1/assistant/conversations")
        .send({ groupId: "000000000000000000000000" })
    ).status,
  ).toBe(404);
  const legacy = await ConversationModel.create({
    actorId: userId,
    messages: [],
    expiresAt: new Date(Date.now() + 60000),
  });
  expect(
    (
      await agent.get(
        `/api/v1/assistant/conversations/${legacy._id}?groupId=${groupId}`,
      )
    ).status,
  ).toBe(409);
  expect(
    (await agent.get("/api/v1/assistant/latest?groupId=" + groupId)).body.id,
  ).toBe(conversation.id);
});
it("isolates groups even when the actor belongs to both", async () => {
  const second = (
    await agent
      .post("/api/v1/groups")
      .set("Idempotency-Key", "second-group")
      .send({ name: "Secret Home" })
  ).body;
  const c2 = (
    await agent
      .post("/api/v1/assistant/conversations")
      .send({ groupId: second.id })
  ).body;
  expect(
    (
      await agent.get(
        `/api/v1/assistant/conversations/${c2.id}?groupId=${groupId}`,
      )
    ).status,
  ).toBe(404);
  output = { action: "summary", groupId: second.id };
  expect((await message()).status).toBe(403);
  const prompt = planner.mock.calls[0][0][0].content;
  expect(prompt).toContain(groupId);
  expect(prompt).not.toContain("Secret Home");
  expect(prompt).not.toContain(second.id);
  expect(
    (await agent.get("/api/v1/assistant/latest?groupId=" + groupId)).body.id,
  ).toBe(conversation.id);
  expect(
    (await agent.get("/api/v1/assistant/latest?groupId=" + second.id)).body.id,
  ).toBe(c2.id);
});
it("revokes conversation reads and turns when group membership ends", async () => {
  await GroupModel.updateOne({ _id: groupId }, { $set: { members: [] } });
  expect(
    (
      await agent.get(
        `/api/v1/assistant/conversations/${conversation.id}?groupId=${groupId}`,
      )
    ).status,
  ).toBe(404);
  expect((await message()).status).toBe(404);
});
it("allows archived-group reads but rejects new expenses", async () => {
  await GroupModel.updateOne({ _id: groupId }, { $set: { archived: true } });
  const draft = output;
  output = { action: "summary", groupId };
  expect((await message()).status).toBe(200);
  output = draft;
  expect((await message("Add dinner", 1)).status).toBe(409);
});
