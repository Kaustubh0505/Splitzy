import { afterAll, afterEach, beforeAll, expect, it, vi } from "vitest";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import request from "supertest";
import { createApp } from "../apps/api/src/app";
import { deviceApprovalHash } from "../apps/api/src/whatsapp-auth";
import { draftSchema } from "../packages/contracts/src";
import { emptyExpenseIntent } from "../apps/api/src/expense-intent";
import type { ReplyButton } from "../apps/whatsapp/src/buttons";
import { createWhatsAppBot } from "../apps/whatsapp/src/bot";
import {
  connect,
  disconnect,
  UserModel,
  ExpenseModel,
  GroupModel,
  WhatsAppChallengeModel,
} from "../packages/application/src";

let db: MongoMemoryReplSet;
beforeAll(async () => {
  db = await MongoMemoryReplSet.create({
    binary: { version: "8.0.17" },
    replSet: { count: 1 },
  });
  await connect(db.getUri("whatsapp_test"));
});
afterAll(async () => {
  await disconnect();
  await db?.stop();
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it("signs up a group owner and an invited friend, saves a corrected expense once, and opens the shared ledger", async () => {
  const planner = vi.fn(async (messages: { content: string }[]) => {
    const text = messages.at(-1)?.content;
    const correction = text === "make it 600";
    return {
      action: "draft_expense",
      followUp: correction,
      draft: { ...emptyExpenseIntent(), amount: correction ? "600" : "500" },
    };
  });
  const output: {
    chat: string;
    text: string;
    id: string;
    buttons?: ReplyButton[];
  }[] = [];
  const number = () => "911111111111";
  const secret = "whatsapp-test-secret-over-thirty-two-characters";
  vi.stubEnv("GROQ_API_KEY", "synthetic-groq-key");
  vi.stubEnv("GROQ_MODEL", "openai/gpt-oss-20b");
  vi.stubEnv("GEMINI_API_KEY", "synthetic-gemini-key");
  vi.stubEnv("GEMINI_MODEL", "");
  const app = createApp(secret, undefined, { whatsappNumber: number });
  const options = {
    number,
    webOrigin: "http://localhost:3100",
    planner,
    deviceLoginSecret: secret,
    send: async (chat: string, text: string, buttons?: ReplyButton[]) => {
      const id = String(output.length + 1);
      output.push({ chat, text, id, buttons });
      return id;
    },
  };
  let bot = createWhatsAppBot(options);
  let event = 0;
  const owner = "101@lid",
    friend = "102@lid";
  async function send(
    chatId: string,
    text: string,
    quotedMessageId?: string,
    messageId = String(++event),
  ) {
    const phone =
      chatId === owner
        ? "911111111111"
        : chatId === friend
          ? "911111111112"
          : undefined;
    const senderIds = phone ? [chatId, phone + "@s.whatsapp.net"] : undefined;
    await bot({ chatId, text, messageId, quotedMessageId, senderIds });
    return output.at(-1)!;
  }

  async function tap(
    chatId: string,
    prompt: (typeof output)[number],
    label: string,
    messageId = String(++event),
  ) {
    const button = prompt.buttons?.find((button) => button.text === label);
    expect(button).toBeDefined();
    await bot({ chatId, text: "", messageId, buttonId: button!.id });
    return output.at(-1)!;
  }

  const welcome = await send(owner, "hi");
  expect(await UserModel.countDocuments()).toBe(0);
  await tap(owner, welcome, "Create account");
  expect((await send(owner, "What's the weather today?")).text).toContain(
    "Send the name",
  );
  expect(await UserModel.countDocuments()).toBe(0);
  const registered = await send(owner, "Kaustubh");
  const createPrompt = await tap(owner, registered, "Create group");
  expect(createPrompt.text).toContain("Send its name");
  expect((await tap(owner, createPrompt, "Cancel")).text).toBe(
    "Group creation cancelled.",
  );
  const naturalCreate = await send(owner, "I want to make a new group");
  expect(naturalCreate.text).toContain(
    "What would you like to call the group?",
  );
  expect(naturalCreate.buttons?.some(({ text }) => text === "Cancel")).toBe(
    true,
  );
  expect((await send(owner, "Could you write me a poem?")).text).toContain(
    "I can help with Splitzy groups and shared expenses",
  );
  expect(await GroupModel.countDocuments()).toBe(0);
  const created = await send(owner, "Call it Goa Trip");
  const listed = await tap(owner, created, "My groups");
  const selected = await tap(owner, listed, "1. Goa Trip");
  expect(selected.text).toContain("Active group: Goa Trip");
  const invitation = await send(owner, "Can you invite a friend for me?");
  const join = new URL(invitation.text.split("\n")[1]).searchParams.get(
    "text",
  )!;
  const invited = await send(friend, join);
  expect(invited.text).toContain("Goa Trip");
  await tap(friend, invited, "Join group");
  expect(await UserModel.countDocuments()).toBe(1);
  expect((await send(friend, "Rahul")).text).toContain("You’re in Goa Trip");
  expect((await GroupModel.findOne())?.members).toHaveLength(2);

  const cancelDraft = await send(owner, "Add 500 and split");
  expect(cancelDraft.text).toContain("Rahul: ₹250.00");
  const cancelRecovery = await send(owner, "Cancel");
  expect(cancelRecovery.text).toContain("swipe right on this preview");
  expect(cancelRecovery.text).toContain("Rahul: ₹250.00");
  expect((await tap(owner, cancelRecovery, "Cancel")).text).toContain(
    "cancelled",
  );
  expect((await send(owner, "PREVIEW")).text).toContain(
    "no active expense preview",
  );
  expect(await ExpenseModel.countDocuments()).toBe(0);
  const original = await send(owner, "Add 500");
  expect(original.text).toContain("Rahul: ₹250.00");
  expect((await send(owner, "And what's the weather?")).text).toContain(
    "I can help with Splitzy groups and shared expenses",
  );
  expect((await send(owner, "Who invented the telephone?")).text).toContain(
    "I can help with Splitzy groups and shared expenses",
  );
  expect((await send(owner, "What's the capital of France?")).buttons).toEqual(
    expect.arrayContaining([expect.objectContaining({ text: "My groups" })]),
  );
  expect((await send(owner, "Show me my expense preview")).text).toContain(
    "Rahul: ₹250.00",
  );
  expect(await ExpenseModel.countDocuments()).toBe(0);
  expect(planner).not.toHaveBeenCalled();
  const blocked = await send(owner, "Add 900");
  expect(blocked.text).toContain("Finish this expense");
  expect(blocked.text).toContain("Rahul: ₹250.00");
  const revised = await send(owner, "make it 600");
  expect(revised.text).toContain("Rahul: ₹300.00");
  expect((await send(owner, "SAVE", original.id)).text).toContain(
    "Rahul: ₹300.00",
  );
  const approvalRecovery = await send(owner, "SAVE");
  expect(approvalRecovery.text).toContain("Rahul: ₹300.00");
  expect(approvalRecovery.text).toContain("reply directly");
  expect((await tap(owner, original, "Save expense")).text).toContain(
    "Rahul: ₹300.00",
  );
  expect((await tap(friend, revised, "Save expense")).text).toContain(
    "no active expense preview",
  );
  expect((await send(owner, "PREVIEW TEXT")).buttons).toBeUndefined();
  expect(await ExpenseModel.countDocuments()).toBe(0);
  bot = createWhatsAppBot(options);
  expect(
    (await tap(owner, approvalRecovery, "Save expense", "save-delivery")).text,
  ).toContain("Saved");
  const receipts = output.length;
  await tap(owner, approvalRecovery, "Save expense", "save-delivery");
  expect(output).toHaveLength(receipts);
  await send(owner, "SAVE", revised.id);
  expect(await ExpenseModel.countDocuments()).toBe(1);

  const browser = request.agent(app);
  const base = "/api/v1/auth/whatsapp";
  const { body: login } = await browser.post(base + "/start").expect(200);
  const payload = { id: login.id, proof: login.proof };
  expect(
    (await browser.post(base + "/finish").send(payload)).body.pending,
  ).toBe(true);
  expect((await send(friend, "APPROVE " + login.code)).text).toContain(
    "send the prepared LOGIN message first",
  );
  expect(
    (await browser.post(base + "/finish").send(payload)).body.pending,
  ).toBe(true);
  const started = await send(
    friend,
    new URL(login.url).searchParams.get("text")!,
  );
  expect(started.text).toContain("six-digit code");
  expect((await send(friend, login.code)).text).toContain("Approved");
  await request(app)
    .post(base + "/finish")
    .send({ ...payload, proof: "x".repeat(43) })
    .expect(410);
  await browser
    .post(base + "/finish")
    .send(payload)
    .expect(200);
  await browser
    .post(base + "/finish")
    .send(payload)
    .expect(410);
  const { body: user } = await browser.get("/api/v1/auth/me").expect(200);
  expect(user.name).toBe("Rahul");
  expect(user.email).toBe("");
  const { body: groups } = await browser.get("/api/v1/groups").expect(200);
  const { body: ledger } = await browser
    .get("/api/v1/groups/" + groups[0].id)
    .expect(200);
  expect(ledger.expenses).toHaveLength(1);
  expect(ledger.expenses[0].amount).toBe(60000);
  expect(ledger.balances[user.id]).toBe(-30000);
  expect(
    (await browser.get("/api/v1/assistant/latest?groupId=" + groups[0].id))
      .body,
  ).toBeNull();

  await browser
    .post(`/api/v1/groups/${groups[0].id}/settlements`)
    .set("Idempotency-Key", "wa-test-partial-payment")
    .send({
      to: groups[0].ownerId,
      amount: 10000,
      date: ledger.expenses[0].date,
    })
    .expect(201);
  const plannerCalls = planner.mock.calls.length;
  const expensesReply = (await send(friend, "expenses")).text;
  expect(expensesReply.split("\n")[0]).toBe("Goa Trip · all dates");
  expect(expensesReply).toContain("Shared expense · ₹600.00");
  expect(expensesReply).toContain("Paid by Kaustubh");
  expect(expensesReply).toContain("Rahul · ₹300.00");
  expect(expensesReply).toContain("Rahul owes ₹200.00");
  expect(expensesReply).toContain("Kaustubh is owed ₹200.00");
  expect(expensesReply.endsWith("*Total · 1 expense · ₹600.00*")).toBe(true);
  expect((await send(friend, "give me group")).text).toContain("1. Goa Trip");
  expect((await send(friend, "give my group name")).text).toContain(
    "Active group: Goa Trip",
  );
  expect((await send(friend, "okay")).text).toContain("Send EXPENSES");
  expect(
    (await send(friend, "Could you set up a new group called Office Lunch?"))
      .text,
  ).toContain("Send “Office Lunch”");
  expect((await send(friend, "List expenses!")).text).toBe(expensesReply);
  expect((await send(friend, "Never mind")).text).toBe(
    "Group creation cancelled.",
  );
  expect(await GroupModel.exists({ name: "List expenses!" })).toBeNull();
  expect(await GroupModel.exists({ name: "Office Lunch" })).toBeNull();

  const device = "/api/v1/auth/whatsapp/device";
  const otherBrowser = request.agent(app);
  const { body: deviceRequest, headers } = await otherBrowser
    .post(device + "/start")
    .expect(200);
  expect(deviceRequest.code).toMatch(/^SZ-(?:[0-9A-F]{4}-){3}[0-9A-F]{4}$/);
  expect(headers["set-cookie"][0]).toMatch(/HttpOnly/i);
  expect(
    (await otherBrowser.post(device + "/finish").expect(200)).body,
  ).toEqual(deviceRequest);
  const wrongCode =
    deviceRequest.code.slice(0, -1) +
    (deviceRequest.code.endsWith("0") ? "1" : "0");
  expect((await send(owner, wrongCode)).text).toContain("invalid, expired");
  expect((await send(owner, "SZ-123456")).text).toContain("Get a new code");
  expect((await send("106@lid", deviceRequest.code)).text).toContain(
    "Create or link your Splitzy account",
  );
  expect(
    (await otherBrowser.post(device + "/finish").expect(200)).body,
  ).toEqual(deviceRequest);
  // WhatsApp may supply only the opaque sender address and no phone alias.
  await bot({
    chatId: friend,
    text: deviceRequest.code.toLowerCase(),
    messageId: String(++event),
  });
  expect(output.at(-1)?.text).toContain("Approved");
  expect((await send(owner, deviceRequest.code)).text).toContain(
    "already used",
  );
  expect(
    (
      await request(app)
        .post(device + "/finish")
        .expect(200)
    ).body,
  ).toEqual({});
  const { body: opened } = await otherBrowser
    .post(device + "/finish")
    .expect(200);
  expect(opened.user.id).toBe(user.id);
  expect(
    (await otherBrowser.post(device + "/finish").expect(200)).body,
  ).toEqual({ completed: true });
  expect((await otherBrowser.get("/api/v1/auth/me").expect(200)).body.id).toBe(
    user.id,
  );
  const { body: expired } = await otherBrowser
    .post(device + "/start")
    .expect(200);
  await WhatsAppChallengeModel.updateOne(
    { approvalHash: deviceApprovalHash(secret, expired.code) },
    { $set: { expiresAt: new Date(Date.now() - 1000) } },
  );
  expect((await send(friend, expired.code)).text).toContain("expired");
  expect(
    (await otherBrowser.post(device + "/finish").expect(200)).body,
  ).toEqual({});
  const { body: canceled } = await otherBrowser
    .post(device + "/start")
    .expect(200);
  await otherBrowser.post(device + "/cancel").expect(200);
  expect((await send(friend, canceled.code)).text).toContain("Get a new code");
  expect(planner).toHaveBeenCalledTimes(plannerCalls);

  const inviteAgain = await send(owner, "INVITE");
  const joinAgain = new URL(inviteAgain.text.split("\n")[1]).searchParams.get(
    "text",
  )!;
  const late = "103@lid";
  await send(late, joinAgain);
  await send(late, "JOIN");
  await send("104@lid", joinAgain);
  await send("104@lid", "JOIN");
  await send("104@lid", "One Recipient");
  expect((await send(late, "Too Late")).text).toContain("expired");
  expect(await UserModel.exists({ name: "Too Late" })).toBeNull();

  const query = "How much have we spent?";
  const content = JSON.stringify({
    decision: {
      action: "query",
      followUp: false,
      queries: [
        draftSchema.parse({
          ...Object.fromEntries(
            Object.keys(draftSchema.shape).map((key) => [key, null]),
          ),
          metric: "total",
          clear: [],
        }),
      ],
    },
  });
  const fetcher = vi.fn(async (url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    if (url.startsWith("https://generativelanguage.googleapis.com/")) {
      expect(url).toContain("/gemini-3.5-flash-lite:generateContent");
      expect(new Headers(init.headers).get("x-goog-api-key")).toBe(
        "synthetic-gemini-key",
      );
      expect(body.contents.at(-1).parts[0].text).toBe(query);
      expect(body.systemInstruction.parts[0].text).toContain(
        'Prior resolved read queries: [{"metric":"list"}]',
      );
      return Response.json({
        candidates: [
          { finishReason: "STOP", content: { parts: [{ text: content }] } },
        ],
      });
    }
    expect(url).toBe("https://api.groq.com/openai/v1/chat/completions");
    expect(new Headers(init.headers).get("authorization")).toBe(
      "Bearer synthetic-groq-key",
    );
    expect(body.model).toBe("openai/gpt-oss-20b");
    expect(body.messages.at(-1).content).toBe(query);
    return Response.json({ choices: [{ message: { content } }] });
  });
  vi.stubGlobal("fetch", fetcher);
  const { planner: _mockPlanner, ...botOptions } = options;
  bot = createWhatsAppBot(botOptions);
  const whatsappAnswer = (await send(friend, query)).text;
  const assistant = "/api/v1/assistant/conversations";
  const groupId = groups[0].id;
  const { body: conversation } = await browser
    .post(assistant)
    .send({ groupId })
    .expect(201);
  const { body: result } = await browser
    .post(`${assistant}/${conversation.id}/messages`)
    .send({ message: query, groupId, version: conversation.version })
    .expect(200);
  expect(whatsappAnswer).toContain("Total spent: ₹600.00");
  expect(result.messages.at(-1).content).toBe(whatsappAnswer);
  expect(fetcher).toHaveBeenCalledTimes(2);
  fetcher.mockResolvedValueOnce(
    new Response("private provider details", { status: 503 }),
  );
  fetcher.mockResolvedValueOnce(
    new Response("private provider details", { status: 503 }),
  );
  const outageReply = (await send(friend, query)).text;
  expect(outageReply).toContain("Gemini is temporarily unavailable");
  expect(outageReply).toContain(
    "You can still send GROUPS, EXPENSES, or PREVIEW",
  );
  expect((await send(friend, "expenses")).text).toBe(expensesReply);
  expect(fetcher).toHaveBeenCalledTimes(4);
});

it("links WhatsApp to a signed-in user and resumes an invitation on the same account", async () => {
  const output: string[] = [];
  const number = () => "911111111111";
  const bot = createWhatsAppBot({
    number,
    webOrigin: "http://localhost:3100",
    async send(_chat, text) {
      return String(output.push(text));
    },
  });
  const app = createApp(
    "whatsapp-link-test-secret-over-thirty-two-characters",
    undefined,
    { whatsappNumber: number },
  );
  const sender = request.agent(app);
  const invitee = request.agent(app);
  const password = "CorrectHorse123!";
  await sender
    .post("/api/v1/auth/register")
    .send({ name: "Web Owner", email: "whatsapp-owner@example.test", password })
    .expect(201);
  const { body: user } = await invitee
    .post("/api/v1/auth/register")
    .send({
      name: "Web Member",
      email: "whatsapp-member@example.test",
      password,
    })
    .expect(201);
  const { body: group } = await sender
    .post("/api/v1/groups")
    .set("Idempotency-Key", "wa-test-group")
    .send({ name: "Web group" })
    .expect(201);
  const { body: invite } = await sender
    .post(`/api/v1/groups/${group.id}/invitations`)
    .set("Idempotency-Key", "wa-test-invite")
    .expect(201);
  const chatId = "105@lid";
  let sequence = 0;
  const send = (text: string) =>
    bot({ chatId, text, messageId: String(++sequence) });
  await send("JOIN " + invite.token);
  await send("JOIN");
  await send("LINK");

  const base = "/api/v1/auth/whatsapp/link";
  const { body: challenge } = await invitee.post(base + "/start").expect(200);
  await send(new URL(challenge.url).searchParams.get("text")!);
  await send("APPROVE " + challenge.code);
  const finish = { id: challenge.id, proof: challenge.proof };
  await sender
    .post(base + "/finish")
    .send(finish)
    .expect(410);
  await invitee
    .post(base + "/finish")
    .send(finish)
    .expect(200);
  await send("JOIN");
  expect(output.at(-1)).toContain("You’re in Web group");
  const { body: groups } = await invitee.get("/api/v1/groups").expect(200);
  expect(groups[0].members).toContain(user.id);
  expect(await UserModel.countDocuments({ name: "Web Member" })).toBe(1);
});
