import { beforeAll, afterAll, it, expect, vi } from "vitest";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import request from "supertest";
import {
  connect,
  disconnect,
  ExpenseModel,
} from "../packages/application/src/index";
import { createApp } from "../apps/api/src/app";
import { emptyExpenseIntent } from "../apps/api/src/expense-intent";
import { flushTracing } from "../apps/api/src/tracing";
let db: MongoMemoryReplSet;
beforeAll(async () => {
  db = await MongoMemoryReplSet.create({
    binary: { version: "8.0.17" },
    replSet: { count: 1 },
  });
  await connect(db.getUri("tracing_api"));
});
afterAll(async () => {
  await flushTracing();
  await disconnect();
  await db.stop();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
it("an unavailable LangSmith cannot change previews, approvals, session access or duplicate-save protection", async () => {
  vi.stubEnv("LANGSMITH_TRACING", "true");
  vi.stubEnv("LANGSMITH_API_KEY", "PRIVATE-TRACE-KEY");
  vi.spyOn(console, "warn").mockImplementation(() => {});
  const bodies: any[] = [];
  const network = vi.fn(async (_url: unknown, init: any) => {
    bodies.push(JSON.parse(await new Response(init.body).text()));
    return new Response("PRIVATE-TRANSPORT-ERROR", { status: 401 });
  });
  vi.stubGlobal("fetch", network);
  const planner = vi.fn(async () => ({
    action: "draft_expense",
    followUp: false,
    draft: {
      ...emptyExpenseIntent(),
      amount: "987.65",
      description: "PRIVATE-EXPENSE",
    },
  }));
  const app = createApp(
    "tracing-test-secret-over-thirty-two-characters",
    "http://localhost:3100",
    { assistantPlanner: planner },
  );
  const agent = request.agent(app);
  const user = await agent
    .post("/api/v1/auth/register")
    .send({
      name: "PRIVATE-USER",
      email: "private@example.test",
      password: "CorrectHorse123!",
    });
  expect(user.status).toBe(201);
  const group = await agent
    .post("/api/v1/groups")
    .set("Idempotency-Key", "trace-group")
    .send({ name: "PRIVATE-GROUP" });
  const groupId = group.body.id;
  const c = (
    await agent.post("/api/v1/assistant/conversations").send({ groupId })
  ).body;
  const reply = await agent
    .post(`/api/v1/assistant/conversations/${c.id}/messages`)
    .send({
      message: "PRIVATE-MESSAGE split 987.65",
      groupId,
      version: c.version,
    });
  expect(reply.status).toBe(200);
  expect(reply.body.pending.expense.amount).toBe(98765);
  expect(reply.body).not.toHaveProperty("traceId");
  await flushTracing(5000);
  expect(network).toHaveBeenCalledOnce();
  expect(planner).toHaveBeenCalledOnce();
  expect(JSON.stringify(bodies)).not.toMatch(/PRIVATE-|98765|private@example/);
  expect(JSON.stringify(bodies)).not.toContain(groupId);
  expect(JSON.stringify(bodies)).not.toContain(user.body.id);
  const decision = () =>
    agent
      .post(`/api/v1/assistant/conversations/${c.id}/decision`)
      .send({ pendingId: reply.body.pending.id, confirm: true, groupId });
  expect((await decision()).status).toBe(200);
  expect((await decision()).status).toBe(200);
  expect(await ExpenseModel.countDocuments()).toBe(1);
  expect((await agent.get("/api/v1/auth/me")).status).toBe(200);
  expect(planner).toHaveBeenCalledOnce();
});
