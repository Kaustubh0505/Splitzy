import { mcpCall } from "../../mcp-server/src/client";
import { changeExpense, recordSettlement } from "@splitzy/application";
import { wireSchema, systemPrompt } from "./interpretation";
import {
  draftSchema,
  mergeDraft,
  resolveQuery,
  timezoneOrDefault,
  type ReadQuery,
} from "@splitzy/contracts";
import { Annotation, StateGraph, START, END } from "@langchain/langgraph";
import { z } from "zod";
import { expenseSchema, id, day } from "@splitzy/contracts";
import {
  AppError,
  member,
  UserModel,
  ConversationModel,
  detail,
  createExpense,
} from "@splitzy/application";
import { randomUUID } from "node:crypto";
import type { Express } from "express";
import { rateLimit } from "express-rate-limit";

export const decisionSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("clarify"),
    question: z.string().min(1).max(500),
  }),
  z.object({
    action: z.literal("query"),
    followUp: z.boolean(),
    queries: z.array(draftSchema).min(1).max(2),
  }),
  z.object({
    action: z.literal("create_expense"),
    groupId: id,
    expense: expenseSchema,
  }),
  z.object({
    action: z.enum(["balances", "expenses", "summary"]),
    groupId: id,
    from: day.optional(),
    to: day.optional(),
    search: z.string().max(100).optional(),
  }),
]);
export type Decision = z.infer<typeof decisionSchema>;
export type Planner = (
  messages: { role: string; content: string }[],
  options?: { deadline?: number; usage?: (usage: unknown) => void },
) => Promise<unknown>;
export function groqPlanner(): Planner | undefined {
  const key = process.env.GROQ_API_KEY?.trim();
  if (!key) return;
  return async (messages, options) => {
    try {
      const response = await fetch(
        "https://api.groq.com/openai/v1/chat/completions",
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${key}`,
            "Content-Type": "application/json",
          },
          signal: AbortSignal.timeout(
            Math.max(1, (options?.deadline ?? Date.now() + 20000) - Date.now()),
          ),
          body: JSON.stringify({
            model:
              !process.env.GROQ_MODEL ||
              process.env.GROQ_MODEL === "llama-3.3-70b-versatile"
                ? "openai/gpt-oss-20b"
                : process.env.GROQ_MODEL,
            temperature: 0,
            max_completion_tokens: 1600,
            response_format: {
              type: "json_schema",
              json_schema: {
                name: "splitzy_decision",
                strict: true,
                schema: z.toJSONSchema(wireSchema),
              },
            },
            messages,
          }),
        },
      );
      if (!response.ok) {
        const message =
          response.status === 429
            ? "Groq rate limit reached. Wait a minute and try again."
            : response.status === 401
              ? "Groq rejected the API key. Check GROQ_API_KEY and restart."
              : response.status === 404
                ? "The configured Groq model is unavailable. Check GROQ_MODEL and restart."
                : "Groq is temporarily unavailable. Try again.";
        throw new AppError(503, message, "AI_UNAVAILABLE");
      }
      const body = (await response.json()) as any;
      options?.usage?.(body.usage);
      if (body.choices?.[0]?.finish_reason === "length")
        throw new SyntaxError("Truncated model output");
      const parsed = wireSchema.parse(
        JSON.parse(body.choices[0].message.content),
      ).decision;
      return parsed.action === "create_expense"
        ? {
            action: parsed.action,
            groupId: parsed.groupId,
            expense: JSON.parse(parsed.expenseJson),
          }
        : parsed;
    } catch (error) {
      if (
        error instanceof AppError ||
        error instanceof SyntaxError ||
        error instanceof z.ZodError
      )
        throw error;
      throw new AppError(
        503,
        "The AI provider is unavailable or returned an invalid response. Your ledger was not changed. Try again.",
        "AI_UNAVAILABLE",
      );
    }
  };
}
const State = Annotation.Root({
  messages: Annotation<{ role: string; content: string }[]>(),
  decision: Annotation<Decision>(),
});
export async function plan(
  planner: Planner,
  messages: { role: string; content: string }[],
) {
  const deadline = Date.now() + 20000;
  const interpret = async (messages: { role: string; content: string }[]) => {
    try {
      return decisionSchema.parse(await planner(messages, { deadline }));
    } catch (error) {
      if (error instanceof AppError || Date.now() >= deadline) throw error;
      return decisionSchema.parse(
        await planner(
          [
            ...messages,
            {
              role: "system",
              content:
                "Your last decision was invalid. Return a complete valid decision matching the provided schema. Do not change user intent.",
            },
          ],
          { deadline },
        ),
      );
    }
  };
  const graph = new StateGraph(State)
    .addNode("understand", async (state) => ({
      decision: await interpret(state.messages),
    }))
    .addNode("validate", (state) => ({
      decision: decisionSchema.parse(state.decision),
    }))
    .addEdge(START, "understand")
    .addEdge("understand", "validate")
    .addEdge("validate", END)
    .compile();
  try {
    return (await graph.invoke({ messages }, { recursionLimit: 5 })).decision;
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError(
      422,
      "I could not interpret that request reliably. Please restate the question or specify the missing member or filter.",
    );
  }
}
const deadline = () => new Date(Date.now() + 30 * 86400000);
const money = (n: number) => `₹${(n / 100).toFixed(2)}`;
export function mountAssistant(app: Express, planner = groqPlanner()) {
  const base = "/api/v1/assistant";
  app.use(
    base,
    rateLimit({
      windowMs: 60000,
      limit: 12,
      standardHeaders: "draft-8",
      legacyHeaders: false,
    }),
  );
  app.get(base + "/config", (_req, res) => res.json({ enabled: !!planner }));
  async function owned(
    actor: string,
    conversationId: string,
    expectedGroup: unknown,
  ) {
    const c = await ConversationModel.findOne({
      _id: id.parse(conversationId),
      actorId: actor,
      expiresAt: { $gt: new Date() },
    });
    if (!c) throw new AppError(404, "Conversation not found.");
    if (!c.groupId)
      throw new AppError(
        409,
        "Open a group and start a new conversation. This older conversation has no group context.",
      );
    if (c.groupId !== id.parse(expectedGroup))
      throw new AppError(404, "Conversation not found in this group.");
    await member(actor, c.groupId);
    return c;
  }
  app.post(base + "/conversations", async (req, res) => {
    const { groupId } = z.object({ groupId: id }).parse(req.body);
    await member(res.locals.actor, groupId);
    const c = await ConversationModel.create({
      actorId: res.locals.actor,
      groupId,
      messages: [],
      expiresAt: deadline(),
    });
    res.status(201).json({
      id: String(c._id),
      groupId: c.groupId,
      messages: [],
      version: 0,
      pending: null,
      status: "idle",
    });
  });
  app.get(base + "/latest", async (req, res) => {
    const groupId = id.parse(req.query.groupId);
    await member(res.locals.actor, groupId);
    const c = await ConversationModel.findOne({
      actorId: res.locals.actor,
      groupId,
      expiresAt: { $gt: new Date() },
    }).sort({ createdAt: -1 });
    res.json(
      c
        ? {
            id: String(c._id),
            groupId: c.groupId,
            messages: c.messages,
            pending: c.pending,
            status: c.status,
            version: c.version,
          }
        : null,
    );
  });
  app.get(base + "/conversations/:id", async (req, res) => {
    const c = await owned(
      res.locals.actor,
      String(req.params.id),
      req.query.groupId,
    );
    res.json({
      id: String(c._id),
      groupId: c.groupId,
      messages: c.messages,
      pending: c.pending,
      status: c.status,
      version: c.version,
    });
  });
  app.post(base + "/conversations/:id/messages", async (req, res) => {
    if (!planner)
      throw new AppError(
        503,
        "Add GROQ_API_KEY to the root .env and restart to enable the assistant.",
      );
    const input = z
        .object({
          message: z.string().trim().min(1).max(2000),
          version: z.number().int().nonnegative(),
        })
        .parse(req.body),
      actor = res.locals.actor;
    const c = await owned(actor, String(req.params.id), req.body.groupId);
    if (c.version !== input.version || c.status !== "idle")
      throw new AppError(
        409,
        "Review or cancel the pending expense first, or reload this conversation.",
      );
    if (c.messages.length >= 80)
      throw new AppError(409, "Start a new conversation to continue.");
    const ledger = await detail(actor, c.groupId);
    const actorUser = await UserModel.findById(actor);
    const timezone = timezoneOrDefault(actorUser?.timezone);
    const messages = [...c.messages, { role: "user", content: input.message }];
    const system = systemPrompt(
      ledger,
      actor,
      timezone,
      c.queryContext ?? [],
      c.clarification ?? null,
    );
    const decision = await plan(planner, [
      { role: "system", content: system },
      ...messages
        .slice(-20)
        .map((m: any) => ({ role: m.role, content: m.content })),
    ]);
    let answer = "",
      pending: any = null,
      evidence: any = null,
      queryContext: ReadQuery[] = c.queryContext ?? [],
      clarification: any = null;
    if (decision.action === "clarify") {
      answer = decision.question;
      clarification = c.clarification ?? null;
    } else if (decision.action === "query") {
      try {
        const currentLedger = await detail(actor, c.groupId);
        let drafts = decision.queries;
        const saved = decision.followUp ? c.clarification : null;
        if (saved?.drafts) {
          drafts = saved.drafts.map((old: any, index: number) =>
            decision.queries.length === 1
              ? index === saved.failedIndex
                ? mergeDraft(old, decision.queries[0])
                : old
              : mergeDraft(
                  old,
                  decision.queries[index] ??
                    draftSchema.parse(
                      Object.fromEntries(
                        Object.keys(draftSchema.shape).map((key) => [
                          key,
                          key === "clear" ? [] : null,
                        ]),
                      ),
                    ),
                ),
          );
        }
        clarification = {
          drafts,
          followUp: saved?.drafts ? saved.followUp : decision.followUp,
          failedIndex: 0,
          slots: [],
        };
        const queries = drafts.map((draft, index) => {
          clarification.failedIndex = index;
          const base = clarification.followUp
            ? (queryContext[index] ?? queryContext[0])
            : undefined;
          return resolveQuery(
            draft,
            base,
            actor,
            currentLedger.members,
            timezone,
          );
        });
        const results = await Promise.all(
          queries.map(async (q, index) => {
            clarification.failedIndex = index;
            return mcpCall<{ content: string; evidence: any }>(
              { actor, groupId: c.groupId, scopes: ["read"] },
              "query_ledger",
              { groupId: c.groupId, query: q, timezone },
            );
          }),
        );
        queryContext = queries;
        clarification = null;
        answer = results.map((r) => r.content).join("\n\n");
        evidence = results.map((r) => r.evidence);
      } catch (error) {
        if (error instanceof AppError) throw error;
        if (clarification) clarification.slots = [(error as Error).message];
        answer =
          (error as Error).name === "ZodError"
            ? "Those filters are not valid. Which member, date range, or amount did you mean?"
            : (error as Error).message;
      }
    } else {
      if (decision.groupId !== c.groupId)
        throw new AppError(
          403,
          "This assistant works only in the open group. Open the other group to ask about it.",
        );
      const d = await detail(actor, c.groupId);
      if (decision.action === "create_expense") {
        if (d.group.archived)
          throw new AppError(409, "Restore this group before adding expenses.");
        let allocations;
        try {
          allocations = await mcpCall<{ userId: string; amount: number }[]>(
            { actor, groupId: c.groupId, scopes: ["read"] },
            "calculate_split",
            { groupId: c.groupId, expense: decision.expense },
          );
        } catch {
          throw new AppError(
            422,
            "The proposed shares are invalid. Restate the payer and participants; nothing was saved.",
          );
        }
        pending = {
          id: randomUUID(),
          groupId: decision.groupId,
          groupName: d.group.name,
          expense: decision.expense,
          shares: allocations.map((a) => ({
            name: d.members.find((m) => m.id === a.userId)?.name,
            amount: a.amount,
          })),
          payer: d.members.find((m) => m.id === decision.expense.paidBy)?.name,
          expiresAt: new Date(Date.now() + 10 * 60000).toISOString(),
        };
        answer = "Review this expense. Nothing has been saved yet.";
      } else {
        if (decision.from && decision.to && decision.from > decision.to)
          throw new AppError(400, "The start date must precede the end date.");
        const expenses = d.expenses.filter(
          (e) =>
            !e.reversed &&
            (!decision.from || e.date >= decision.from) &&
            (!decision.to || e.date <= decision.to) &&
            (!decision.search ||
              e.description
                .toLowerCase()
                .includes(decision.search.toLowerCase())),
        );
        answer =
          decision.action === "balances"
            ? `Current balances in ${d.group.name} (positive: owed to you; negative: you owe):\n` +
              Object.entries(d.balances)
                .map(
                  ([uid, n]) =>
                    `${d.members.find((m) => m.id === uid)?.name}: ${money(n)}`,
                )
                .join("\n")
            : decision.action === "summary"
              ? `${d.group.name}: ${expenses.length} matching expenses totaling ${money(expenses.reduce((sum, e) => sum + e.amount, 0))}.`
              : `${expenses.length} matching expenses in ${d.group.name}:\n` +
                expenses
                  .slice(0, 30)
                  .map(
                    (e) => `${e.date} · ${e.description} · ${money(e.amount)}`,
                  )
                  .join("\n") +
                (expenses.length > 30
                  ? "\nShowing the first 30. Narrow your dates or search."
                  : "");
      }
    }
    const updated = await ConversationModel.findOneAndUpdate(
      { _id: c._id, actorId: actor, version: input.version, status: "idle" },
      {
        $set: {
          messages: [
            ...messages,
            {
              role: "assistant",
              content: answer,
              ...(evidence ? { evidence } : {}),
            },
          ],
          queryContext,
          clarification,
          pending,
          status: pending ? "pending" : "idle",
          expiresAt: deadline(),
        },
        $inc: { version: 1 },
      },
      { new: true },
    );
    if (!updated)
      throw new AppError(
        409,
        "Another request changed this conversation. Reload it.",
      );
    res.json({
      id: String(updated._id),
      groupId: updated.groupId,
      messages: updated.messages,
      pending: updated.pending,
      status: updated.status,
      version: updated.version,
    });
  });
  app.post(base + "/conversations/:id/decision", async (req, res) => {
    const input = z
        .object({ pendingId: z.uuid(), confirm: z.boolean() })
        .parse(req.body),
      actor = res.locals.actor;
    const c = await owned(actor, String(req.params.id), req.body.groupId);
    if (c.pending?.id !== input.pendingId)
      throw new AppError(409, "This proposal is no longer current.");
    if (c.pending.groupId !== c.groupId)
      throw new AppError(
        409,
        "This proposal does not belong to this group. Start a new conversation.",
      );
    if (c.status === "saved") return res.json({ saved: true });
    const claimed = await ConversationModel.findOneAndUpdate(
      {
        _id: c._id,
        actorId: actor,
        "pending.id": input.pendingId,
        status: input.confirm ? { $in: ["pending", "executing"] } : "pending",
      },
      {
        $set: {
          status: input.confirm ? "executing" : "idle",
          ...(!input.confirm ? { pending: null } : {}),
        },
        $inc: { version: 1 },
      },
      { new: true },
    );
    if (!claimed)
      throw new AppError(
        409,
        "This proposal is already being processed. Reload the conversation.",
      );
    if (!input.confirm) return res.json({ cancelled: true });
    let saved = false;
    try {
      if (
        c.status !== "executing" &&
        Date.parse(c.pending.expiresAt) <= Date.now()
      )
        throw new AppError(
          409,
          "This proposal expired. Cancel it and request a new expense.",
        );
      const operation = c.pending.operation ?? "create_expense",
        payload = c.pending.payload;
      const operationKey = "assistant:" + input.pendingId;
      if (operation === "create_expense")
        await createExpense(actor, c.groupId, c.pending.expense, operationKey);
      else if (
        operation === "update_expense" ||
        operation === "reverse_expense"
      )
        await changeExpense(
          actor,
          c.groupId,
          id.parse(payload.expenseId),
          {
            version: z.number().int().positive().parse(payload.version),
            ...(operation === "reverse_expense"
              ? { reverse: true }
              : { expense: payload.expense }),
          },
          operationKey,
        );
      else if (operation === "record_settlement")
        await recordSettlement(actor, c.groupId, payload.payment, operationKey);
      else throw new AppError(400, "Unsupported proposal.");
      saved = true;
      await ConversationModel.updateOne(
        { _id: c._id, status: "executing" },
        {
          $set: { status: "saved" },
          $push: {
            messages: {
              role: "assistant",
              content:
                "Approved change saved. Your ledger is up to date. Start a new conversation for another request.",
            },
          },
        },
      );
      res.json({ saved: true });
    } catch (error) {
      if (!saved)
        await ConversationModel.updateOne(
          { _id: c._id, status: "executing" },
          { $set: { status: "pending" } },
        );
      throw error;
    }
  });
}
