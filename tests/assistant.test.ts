import { beforeAll, afterAll, beforeEach, it, expect, vi } from "vitest";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import request from "supertest";
import {
  connect,
  disconnect,
  models,
  ExpenseModel,
  GroupModel,
  UserModel,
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

const readDraft = (extra: any) => ({
  metric: null,
  person: null,
  payer: null,
  participant: null,
  category: null,
  search: null,
  from: null,
  to: null,
  period: null,
  amountOp: null,
  amount: null,
  groupBy: null,
  clear: [],
  ...extra,
});
it("persists structured query context, evidence and filtered follow-ups", async () => {
  output = {
    action: "query",
    followUp: false,
    queries: [
      readDraft({ metric: "list", from: "2026-11-01", to: "2026-11-08" }),
    ],
  };
  const first = await message("Show expenses this week");
  expect(first.status).toBe(200);
  expect(first.body.messages.at(-1).evidence[0].query.from).toBe("2026-11-01");
  output = {
    action: "query",
    followUp: true,
    queries: [readDraft({ category: "Food" })],
  };
  const next = await message("And only food?", 1);
  expect(next.body.messages.at(-1).evidence[0].query).toMatchObject({
    metric: "list",
    category: "Food",
    from: "2026-11-01",
    to: "2026-11-08",
  });
});
it("resets filters on a new question and executes at most two comparisons", async () => {
  output = {
    action: "query",
    followUp: false,
    queries: [readDraft({ metric: "total", category: "Food" })],
  };
  await message();
  output = {
    action: "query",
    followUp: false,
    queries: [
      readDraft({ metric: "paid", person: "me" }),
      readDraft({ metric: "share", person: "me" }),
    ],
  };
  const reply = await message("Compare what I paid and my share", 1);
  expect(reply.body.messages.at(-1).evidence).toHaveLength(2);
  expect(reply.body.messages.at(-1).evidence[0].query.category).toBeUndefined();
  output = {
    action: "query",
    followUp: false,
    queries: [
      readDraft({ metric: "total" }),
      readDraft({ metric: "total" }),
      readDraft({ metric: "total" }),
    ],
  };
  expect((await message("three queries", 2)).status).toBe(422);
});

it("recovers an unresolved comparison member without losing the other query", async () => {
  const users = await UserModel.create([
    { name: "Rahul Sharma", email: "rs@example.test" },
    { name: "Rahul Verma", email: "rv@example.test" },
  ]);
  await GroupModel.updateOne(
    { _id: groupId },
    { $addToSet: { members: { $each: users.map((u) => String(u._id)) } } },
  );
  output = {
    action: "query",
    followUp: false,
    queries: [
      readDraft({ metric: "paid", person: "me" }),
      readDraft({ metric: "paid", person: "Rahul" }),
    ],
  };
  const first = await message("Compare what I paid and what Rahul paid");
  expect(first.body.messages.at(-1).content).toContain("Which Rahul");
  expect(first.body.messages.at(-1).evidence).toBeUndefined();
  output = {
    action: "query",
    followUp: true,
    queries: [readDraft({ person: "Rahul Sharma" })],
  };
  const next = await message("Rahul Sharma", 1);
  expect(next.body.messages.at(-1).evidence).toHaveLength(2);
  expect(next.body.messages.at(-1).evidence[0].query.person).toBe(userId);
  expect(next.body.messages.at(-1).evidence[1].query.person).toBe(
    String(users[0]._id),
  );
});

it("rechecks membership after interpretation before exposing ledger results", async () => {
  planner.mockImplementationOnce(async () => {
    await GroupModel.updateOne({ _id: groupId }, { $set: { members: [] } });
    return {
      action: "query",
      followUp: false,
      queries: [readDraft({ metric: "total" })],
    };
  });
  expect((await message()).status).toBe(404);
});

it("defaults typed drafts, revises previews and rejects stale approvals", async () => {
  const { emptyExpenseIntent } = await import("../apps/api/src/expense-intent");
  output = {
    action: "draft_expense",
    followUp: false,
    draft: { ...emptyExpenseIntent(), amount: "500" },
  };
  const first = await message("split 500 equally");
  expect(first.status).toBe(200);
  expect(first.body.pending.expense.paidBy).toBe(userId);
  expect(first.body.pending.expense.description).toBe("Shared expense");
  output = {
    action: "draft_expense",
    followUp: true,
    draft: { ...emptyExpenseIntent(), amount: "600" },
  };
  const second = await message("make it 600", first.body.version);
  expect(second.status).toBe(200);
  expect(second.body.pending.expense.amount).toBe(60000);
  expect(second.body.pending.id).not.toBe(first.body.pending.id);
  expect((await decide(first.body.pending.id)).status).toBe(409);
  expect(await ExpenseModel.countDocuments()).toBe(0);
  expect((await decide(second.body.pending.id)).status).toBe(200);
  expect(await ExpenseModel.countDocuments()).toBe(1);
});
it("persists incomplete drafts and invalidates an ambiguous correction", async () => {
  const { emptyExpenseIntent } = await import("../apps/api/src/expense-intent");
  output = {
    action: "draft_expense",
    followUp: false,
    draft: emptyExpenseIntent(),
  };
  const first = await message("split equally");
  expect(first.body.pending).toBeNull();
  expect(first.body.expenseDraft).toBeTruthy();
  output = {
    action: "draft_expense",
    followUp: true,
    draft: { ...emptyExpenseIntent(), amount: "500" },
  };
  const second = await message("500", first.body.version);
  expect(second.body.pending).toBeTruthy();
  output = {
    action: "draft_expense",
    followUp: true,
    draft: { ...emptyExpenseIntent(), payer: "Unknown" },
  };
  const third = await message("Unknown paid", second.body.version);
  expect(third.status).toBe(200);
  expect(third.body.pending).toBeNull();
  expect((await decide(second.body.pending.id)).status).toBe(409);
});

it("preserves a pending draft during reads and clears it on cancellation", async () => {
  const { emptyExpenseIntent } = await import("../apps/api/src/expense-intent");
  output = {
    action: "draft_expense",
    followUp: false,
    draft: { ...emptyExpenseIntent(), amount: "500" },
  };
  const first = await message("split 500 equally");
  const { draftSchema } = await import("../packages/contracts/src/index");
  output = {
    action: "query",
    followUp: false,
    queries: [
      draftSchema.parse({
        ...Object.fromEntries(
          Object.keys(draftSchema.shape).map((k) => [
            k,
            k === "clear" ? [] : null,
          ]),
        ),
        metric: "total",
      }),
    ],
  };
  const read = await message("total spending?", first.body.version);
  expect(read.status).toBe(200);
  expect(read.body.pending.id).toBe(first.body.pending.id);
  expect(read.body.expenseDraft.amount).toBe("500");
  expect((await decide(first.body.pending.id, false)).status).toBe(200);
  expect(
    (await ConversationModel.findById(conversation.id))!.expenseDraft,
  ).toBeNull();
});
it("rejects an unrelated new expense while a preview exists", async () => {
  const { emptyExpenseIntent } = await import("../apps/api/src/expense-intent");
  output = {
    action: "draft_expense",
    followUp: false,
    draft: { ...emptyExpenseIntent(), amount: "500" },
  };
  const first = await message("split 500");
  const second = await message("add another expense", first.body.version);
  expect(second.status).toBe(409);
  expect((await ConversationModel.findById(conversation.id))!.pending.id).toBe(
    first.body.pending.id,
  );
});
it("can correct a legacy new-expense preview without stored draft state", async () => {
  const first = await message();
  const { emptyExpenseIntent } = await import("../apps/api/src/expense-intent");
  output = {
    action: "draft_expense",
    followUp: true,
    draft: { ...emptyExpenseIntent(), description: "Updated dinner" },
  };
  const corrected = await message("call it Updated dinner", first.body.version);
  expect(corrected.status).toBe(200);
  expect(corrected.body.pending.expense.description).toBe("Updated dinner");
  expect(corrected.body.pending.expense.amount).toBe(150001);
  expect((await decide(first.body.pending.id)).status).toBe(409);
});
