import { beforeAll, afterAll, beforeEach, it, expect } from "vitest";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import request from "supertest";
import { randomUUID } from "node:crypto";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import {
  connect,
  disconnect,
  models,
  ExpenseModel,
  GroupModel,
  UserModel,
  SettlementModel,
  ConversationModel,
  McpTokenModel,
  hash,
} from "../packages/application/src/index";
import { createApp } from "../apps/api/src/app";
import { withMcp } from "../apps/mcp-server/src/client";
import { mcpHttp } from "../apps/mcp-server/src/http";
let db: MongoMemoryReplSet,
  agent: ReturnType<typeof request.agent>,
  actor: string,
  groupId: string,
  token: string,
  tokenId: string;
beforeAll(async () => {
  db = await MongoMemoryReplSet.create({
    binary: { version: "8.0.17" },
    replSet: { count: 1 },
  });
  await connect(db.getUri("mcp_tests"), { requireFreshDatabase: true });
});
afterAll(async () => {
  await disconnect();
  await db.stop();
});
beforeEach(async () => {
  for (const m of models) await m.deleteMany({});
  const app = createApp("mcp-test-secret-more-than-thirty-two-characters");
  agent = request.agent(app);
  actor = (
    await agent.post("/api/v1/auth/register").send({
      name: "MCP Tester",
      email: "mcp@example.test",
      password: "CorrectHorse123!",
    })
  ).body.id;
  groupId = (
    await agent
      .post("/api/v1/groups")
      .set("Idempotency-Key", "mcp-test-group")
      .send({ name: "MCP Trip" })
  ).body.id;
  const issued = await agent
    .post("/api/v1/mcp/tokens")
    .send({ name: "Test client", scopes: ["read", "write"] });
  token = issued.body.token;
  tokenId = issued.body.id;
});
const grant = () => ({ actor, scopes: ["read", "write"], groupId });
const expense = () => ({
  description: "MCP Dinner",
  amount: 12000,
  currency: "INR",
  paidBy: actor,
  date: "2026-11-09",
  category: "Food",
  parts: [
    {
      label: "Dinner",
      amount: 12000,
      splitType: "EQUAL",
      participants: [actor],
    },
  ],
});
function text(result: any) {
  return JSON.parse(result.content[0].text);
}
it("discovers tools/resources/prompts and executes scoped reads", async () => {
  await withMcp(grant(), async (c) => {
    expect((await c.listTools()).tools.map((t) => t.name)).toContain(
      "query_ledger",
    );
    expect((await c.listResources()).resources.map((r) => r.uri)).toContain(
      "splitzy://users/me/groups",
    );
    expect((await c.listPrompts()).prompts[0].name).toBe(
      "review_group_spending",
    );
    const result = await c.callTool({
      name: "query_ledger",
      arguments: { groupId, query: { metric: "total" }, timezone: "UTC" },
    });
    expect(text(result).evidence.total).toBe(0);
    expect(
      (await c.readResource({ uri: `splitzy://groups/${groupId}/expenses` }))
        .contents,
    ).toHaveLength(1);
  });
});
it("rejects cross-group tool and resource access", async () => {
  await withMcp(grant(), async (c) => {
    const result = await c.callTool({
      name: "get_group_details",
      arguments: { groupId: "000000000000000000000000" },
    });
    expect(result.isError).toBe(true);
    await expect(
      c.readResource({
        uri: "splitzy://groups/000000000000000000000000/details",
      }),
    ).rejects.toThrow();
  });
});
it("stages idempotent proposals but cannot approve through MCP", async () => {
  await withMcp(grant(), async (c) => {
    const args = { groupId, requestId: randomUUID(), expense: expense() };
    const first = text(
      await c.callTool({ name: "create_expense", arguments: args }),
    );
    const again = text(
      await c.callTool({ name: "create_expense", arguments: args }),
    );
    expect(again.pendingId).toBe(first.pendingId);
    expect(await ExpenseModel.countDocuments()).toBe(0);
    expect(await ConversationModel.countDocuments()).toBe(1);
    expect(
      (await c.listTools()).tools.some((t) => t.name.includes("approve")),
    ).toBe(false);
    const approved = await agent
      .post(`/api/v1/assistant/conversations/${first.conversationId}/decision`)
      .send({ groupId, pendingId: first.pendingId, confirm: true });
    expect(approved.status).toBe(200);
    expect(await ExpenseModel.countDocuments()).toBe(1);
  });
});
it("rejects proposals for a read-only grant", async () => {
  await withMcp({ actor, scopes: ["read"], groupId }, async (c) =>
    expect(
      (
        await c.callTool({
          name: "create_expense",
          arguments: { groupId, requestId: randomUUID(), expense: expense() },
        })
      ).isError,
    ).toBe(true),
  );
});
it("stores token hashes only and never lists secrets", async () => {
  expect(token).toMatch(/^szm_/);
  const stored = await McpTokenModel.findById(tokenId).select("+tokenHash");
  expect(stored.tokenHash).toBe(hash(token));
  const listed = await agent.get("/api/v1/mcp/tokens");
  expect(JSON.stringify(listed.body)).not.toContain(token);
  expect(JSON.stringify(listed.body)).not.toContain(stored.tokenHash);
});
it("accepts an independent HTTP client and rejects missing/revoked tokens and browser origins", async () => {
  const app = mcpHttp();
  expect((await request(app).post("/mcp").send({})).status).toBe(401);
  expect(
    (
      await request(app)
        .post("/mcp")
        .set("Origin", "https://evil.test")
        .send({})
    ).status,
  ).toBe(403);
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((r) => server.once("listening", r));
  const address = server.address() as { port: number };
  const client = new Client({ name: "independent-test", version: "1" });
  try {
    await client.connect(
      new StreamableHTTPClientTransport(
        new URL(`http://127.0.0.1:${address.port}/mcp`),
        { requestInit: { headers: { Authorization: `Bearer ${token}` } } },
      ),
    );
    expect((await client.listTools()).tools.length).toBeGreaterThan(0);
    await agent.delete("/api/v1/mcp/tokens/" + tokenId);
    await expect(
      client.callTool({ name: "get_groups", arguments: {} }),
    ).rejects.toThrow();
  } finally {
    await client.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
it("runs the independent stdio transport without logging into stdout", async () => {
  const client = new Client({ name: "stdio-test", version: "1" });
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: ["--import", "tsx", "apps/mcp-server/src/stdio.ts"],
    cwd: process.cwd(),
    env: Object.fromEntries(
      Object.entries({
        ...process.env,
        MONGODB_URI: db.getUri("mcp_tests"),
        SPLITZY_MCP_TOKEN: token,
      }).filter((e): e is [string, string] => typeof e[1] === "string"),
    ),
    stderr: "pipe",
  });
  try {
    await client.connect(transport);
    expect((await client.listTools()).tools.length).toBeGreaterThan(0);
  } finally {
    await client.close();
  }
});

it("approves updates and reversals through the existing audit and revision rules", async () => {
  const initial = (
    await agent
      .post(`/api/v1/groups/${groupId}/expenses`)
      .set("Idempotency-Key", "mcp-initial-expense")
      .send(expense())
  ).body;
  await withMcp(grant(), async (c) => {
    const next = expense();
    next.amount = 18000;
    next.parts[0].amount = 18000;
    const p = text(
      await c.callTool({
        name: "update_expense",
        arguments: {
          groupId,
          requestId: randomUUID(),
          expenseId: initial.id,
          version: 1,
          expense: next,
        },
      }),
    );
    expect(p.approvalRequired).toBe(true);
    expect(
      (
        await agent
          .post(`/api/v1/assistant/conversations/${p.conversationId}/decision`)
          .send({ groupId, pendingId: p.pendingId, confirm: true })
      ).status,
    ).toBe(200);
    expect((await ExpenseModel.findById(initial.id))!.amount).toBe(18000);
    const reversal = text(
      await c.callTool({
        name: "reverse_expense",
        arguments: {
          groupId,
          requestId: randomUUID(),
          expenseId: initial.id,
          version: 2,
        },
      }),
    );
    expect(
      (
        await agent
          .post(
            `/api/v1/assistant/conversations/${reversal.conversationId}/decision`,
          )
          .send({ groupId, pendingId: reversal.pendingId, confirm: true })
      ).status,
    ).toBe(200);
    expect((await ExpenseModel.findById(initial.id))!.reversed).toBe(true);
  });
});
it("rejects expired external tokens", async () => {
  await McpTokenModel.updateOne(
    { _id: tokenId },
    { $set: { expiresAt: new Date(0) } },
  );
  expect(
    (
      await request(mcpHttp())
        .post("/mcp")
        .set("Authorization", "Bearer " + token)
        .send({})
    ).status,
  ).toBe(401);
});

it("records a payment only after browser approval and within current balances", async () => {
  const receiver = await UserModel.create({
    name: "Receiver",
    email: "receiver@example.test",
  });
  await GroupModel.updateOne(
    { _id: groupId },
    { $addToSet: { members: String(receiver._id) } },
  );
  const e = expense();
  e.paidBy = String(receiver._id);
  e.parts[0].participants = [actor, String(receiver._id)];
  expect(
    (
      await agent
        .post(`/api/v1/groups/${groupId}/expenses`)
        .set("Idempotency-Key", "mcp-payment-source")
        .send(e)
    ).status,
  ).toBe(201);
  await withMcp(grant(), async (c) => {
    const proposal = text(
      await c.callTool({
        name: "record_settlement",
        arguments: {
          groupId,
          requestId: randomUUID(),
          payment: {
            to: String(receiver._id),
            amount: 5000,
            date: "2026-11-09",
            note: "Recorded manually",
          },
        },
      }),
    );
    expect(proposal.approvalRequired).toBe(true);
    expect(await SettlementModel.countDocuments()).toBe(0);
    expect(
      (
        await agent
          .post(
            `/api/v1/assistant/conversations/${proposal.conversationId}/decision`,
          )
          .send({ groupId, pendingId: proposal.pendingId, confirm: true })
      ).status,
    ).toBe(200);
    expect(await SettlementModel.countDocuments()).toBe(1);
  });
});
