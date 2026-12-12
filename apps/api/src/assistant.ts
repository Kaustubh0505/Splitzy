import { cloudflareVoice, mountVoice } from "./voice";
import { geminiModel, geminiPlanner } from "./gemini";
import {
  getTracing,
  recordTraceOutput,
  traceSpan,
  annotateTrace,
  withoutAutomaticTracing,
} from "./tracing";
import { queryLedger } from "../../../packages/application/src/query-service";
import {
  emptyExpenseIntent,
  expenseIntentSchema,
  expenseToIntent,
  mergeExpenseIntent,
  resolveExpenseIntent,
} from "./expense-intent";
import { mcpCall } from "../../mcp-server/src/client";
import { changeExpense, recordSettlement } from "@splitzy/application";
import { wireSchema, systemPrompt, PROMPT_VERSION } from "./interpretation";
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
    action: z.literal("draft_expense"),
    followUp: z.boolean(),
    draft: expenseIntentSchema,
  }),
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
export function groqModel() {
  return !process.env.GROQ_MODEL ||
    process.env.GROQ_MODEL === "llama-3.3-70b-versatile"
    ? "openai/gpt-oss-20b"
    : process.env.GROQ_MODEL;
}
export function groqPlanner(): Planner | undefined {
  const key = process.env.GROQ_API_KEY?.trim();
  if (!key) return;
  return async (messages, options) =>
    traceSpan(
      "groq.attempt",
      async () => {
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
                Math.max(
                  1,
                  (options?.deadline ?? Date.now() + 20000) - Date.now(),
                ),
              ),
              body: JSON.stringify({
                model: groqModel(),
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
            // A rejected generated JSON response is repairable; never retain provider output.
            if (response.status === 400) {
              const failure = (await response.json().catch(() => null)) as any;
              if (failure?.error?.code === "json_validate_failed")
                throw new SyntaxError(
                  "Provider rejected the generated structured decision. Check schema and field constraints.",
                );
            }
            const message =
              response.status === 429
                ? "Groq rate limit reached. Wait a minute and try again."
                : response.status === 401
                  ? "Groq rejected the API key. Check GROQ_API_KEY and restart."
                  : response.status === 404
                    ? "The configured Groq model is unavailable. Check GROQ_MODEL and restart."
                    : "Groq is temporarily unavailable. Try again.";
            throw Object.assign(new AppError(503, message, "AI_UNAVAILABLE"), {
              providerStatus: response.status,
            });
          }
          const body = (await response.json()) as any;
          annotateTrace({
            input_tokens: body.usage?.prompt_tokens,
            output_tokens: body.usage?.completion_tokens,
            total_tokens: body.usage?.total_tokens,
          });
          options?.usage?.(body.usage);
          if (body.choices?.[0]?.finish_reason === "length")
            throw new SyntaxError("Truncated model output");
          const parsed = wireSchema.parse(
            JSON.parse(body.choices[0].message.content),
          ).decision;
          return parsed;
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
      },
      { messages },
      { model: groqModel() },
    );
}
const State = Annotation.Root({
  messages: Annotation<{ role: string; content: string }[]>(),
  decision: Annotation<Decision>(),
});
export async function plan(
  planner: Planner,
  messages: { role: string; content: string }[],
  validate?: (decision: Decision) => void,
) {
  return withoutAutomaticTracing(() =>
    planInternal(planner, messages, validate),
  );
}
async function planInternal(
  planner: Planner,
  messages: { role: string; content: string }[],
  validate?: (decision: Decision) => void,
) {
  const deadline = Date.now() + 20000;
  const interpret = async (messages: { role: string; content: string }[]) => {
    try {
      annotateTrace({ attempt: 1 });
      const raw = await planner(messages, { deadline });
      const result = traceSpan(
        "validation",
        () => decisionSchema.parse(raw),
        raw,
      );
      traceSpan("validation", () => validate?.(result));
      annotateTrace({ action: result.action });
      return result;
    } catch (error) {
      if (error instanceof AppError || Date.now() >= deadline) throw error;
      annotateTrace({ attempt: 2, repair_count: 1 });
      const repaired = decisionSchema.parse(
        await planner(
          [
            ...messages,
            {
              role: "system",
              content: `Your last decision was invalid: ${error instanceof Error ? error.message.slice(0, 1000) : "schema mismatch"}. Return a valid decision matching the schema without changing intent.`,
            },
          ],
          { deadline },
        ),
      );
      traceSpan("validation", () => validate?.(repaired));
      annotateTrace({ action: repaired.action });
      return repaired;
    }
  };
  const graph = new StateGraph(State)
    .addNode("understand", async (state) => ({
      decision: await traceSpan(
        "interpretation",
        () => interpret(state.messages),
        { messages: state.messages },
        { repair_count: 0 },
      ),
    }))
    .addNode("validate", (state) => ({
      decision: traceSpan(
        "validation",
        () => decisionSchema.parse(state.decision),
        state.decision,
      ),
    }))
    .addEdge(START, "understand")
    .addEdge("understand", "validate")
    .addEdge("validate", END)
    .compile();
  try {
    return (
      await withoutAutomaticTracing(() =>
        graph.invoke({ messages }, { recursionLimit: 5, callbacks: [] }),
      )
    ).decision;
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
export const isWhatsAppExpenseList = (text: string) =>
  /^(?:(?:list|show)(?:\s+me)?\s+(?:the\s+)?)?expenses[.!?]*$/i.test(
    text.trim(),
  );
const emptyReadDraft = draftSchema.parse(
  Object.fromEntries(
    Object.keys(draftSchema.shape).map((key) => [
      key,
      key === "clear" ? [] : null,
    ]),
  ),
);

export function createAssistant(
  planner?: Planner,
  channel: "web" | "whatsapp" = "web",
) {
  const model = channel === "whatsapp" ? geminiModel() : groqModel();
  const activePlanner =
    planner ?? (channel === "whatsapp" ? geminiPlanner() : groqPlanner());
  async function owned(
    actor: string,
    conversationId: string,
    expectedGroup: unknown,
  ) {
    const c = await ConversationModel.findOne({
      _id: id.parse(conversationId),
      actorId: actor,
      channel: channel === "web" ? { $ne: "whatsapp" } : channel,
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
  const message = async (
    actor: string,
    conversationId: string,
    body: unknown,
  ) =>
    (
      await getTracing().turn(
        false,
        async () => {
          const input = z
            .object({
              message: z.string().trim().min(1).max(2000),
              version: z.number().int().nonnegative(),
              groupId: id,
            })
            .parse(body);
          const amount =
            channel === "whatsapp"
              ? /^(?:add\s+₹?\s*(\d{1,10}(?:\.\d{1,2})?)(?:\s+and\s+split(?:\s+equally)?)?|split\s+₹?\s*(\d{1,10}(?:\.\d{1,2})?)(?:\s+equally)?)$/i.exec(
                  input.message,
                )
              : null;
          const quickDecision: Decision | null = amount
            ? {
                action: "draft_expense",
                followUp: false,
                draft: {
                  ...emptyExpenseIntent(),
                  amount: amount[1] ?? amount[2],
                },
              }
            : channel === "whatsapp" && isWhatsAppExpenseList(input.message)
              ? {
                  action: "query",
                  followUp: false,
                  queries: [{ ...emptyReadDraft, metric: "list" }],
                }
              : null;
          if (!quickDecision && !activePlanner)
            throw new AppError(
              503,
              `Add ${channel === "whatsapp" ? "GEMINI_API_KEY" : "GROQ_API_KEY"} to the root .env and restart to enable the assistant.`,
              "AI_UNAVAILABLE",
            );
          const c = await owned(actor, conversationId, input.groupId);
          if (
            c.version !== input.version ||
            !(
              ["idle", "pending"].includes(c.status) &&
              (c.status !== "pending" ||
                !c.pending?.operation ||
                c.pending.operation === "create_expense")
            )
          )
            throw new AppError(
              409,
              "Review or cancel the pending expense first, or reload this conversation.",
            );
          if (c.messages.length >= 80)
            throw new AppError(409, "Start a new conversation to continue.");
          const ledger = await detail(actor, c.groupId);
          const actorUser = await UserModel.findById(actor);
          const timezone = timezoneOrDefault(actorUser?.timezone);
          const messages = [
            ...c.messages,
            { role: "user", content: input.message },
          ];
          const currentDraft =
            c.expenseDraft ??
            (c.pending?.expense &&
            (!c.pending.operation || c.pending.operation === "create_expense")
              ? expenseToIntent(c.pending.expense)
              : null);
          const interpret = (model: Planner) => {
            const system = systemPrompt(
              ledger,
              actor,
              timezone,
              c.queryContext ?? [],
              c.clarification ?? null,
              new Date(),
              currentDraft,
            );
            return plan(
              model,
              [
                { role: "system", content: system },
                ...messages
                  .slice(-20)
                  .map((m: any) => ({ role: m.role, content: m.content })),
              ],
              (candidate) => {
                if (candidate.action !== "query") return;
                for (const draft of candidate.queries) {
                  try {
                    const q = resolveQuery(
                      draft,
                      candidate.followUp ? c.queryContext?.[0] : undefined,
                      actor,
                      ledger.members,
                      timezone,
                    );
                    queryLedger(ledger, q, timezone);
                  } catch (error) {
                    if (
                      /Grouping is|Use a payer|Only current|Recorded payments support|Specify both|start date must/.test(
                        (error as Error).message,
                      )
                    )
                      throw error;
                  }
                }
              },
            );
          };
          let decision = quickDecision ?? (await interpret(activePlanner!));
          let answer = "",
            pending: any = c.pending ?? null,
            expenseDraft: any = currentDraft,
            defaulted: string[] = [],
            evidence: any = null,
            queryContext: ReadQuery[] = c.queryContext ?? [],
            clarification: any = null;
          if (decision.action === "draft_expense") {
            if (c.pending && !decision.followUp)
              throw new AppError(
                409,
                "Cancel the current preview before starting another expense.",
                "EXPENSE_PREVIEW_PENDING",
              );
            if (decision.followUp && !expenseDraft)
              throw new AppError(
                409,
                "There is no unfinished expense to correct. Start a new expense.",
              );
            expenseDraft = mergeExpenseIntent(
              decision.followUp ? expenseDraft : undefined,
              decision.draft,
            );
            pending = null;
            try {
              const freshExpenseLedger = await detail(actor, c.groupId);
              const resolved = traceSpan(
                "resolution",
                () =>
                  resolveExpenseIntent(
                    expenseDraft,
                    freshExpenseLedger,
                    actor,
                    timezone,
                  ),
                expenseDraft,
              );
              defaulted = resolved.defaults;
              expenseDraft.date = resolved.expense.date;
              expenseDraft.period = null;
              decision = {
                action: "create_expense",
                groupId: c.groupId,
                expense: resolved.expense,
              };
            } catch (error) {
              decision = {
                action: "clarify",
                question:
                  error instanceof z.ZodError
                    ? "Those expense details are invalid. Check the amount, date and participants."
                    : (error as Error).message,
              };
            }
          }
          if (decision.action === "clarify") {
            if (
              c.pending &&
              !/^(yes|ok|okay|confirm|save)[.! ]*$/i.test(input.message)
            )
              pending = null;
            const question = decision.question;
            answer = traceSpan("render", () => question);
            clarification = c.clarification ?? null;
          } else if (decision.action === "query") {
            try {
              const currentLedger = quickDecision
                ? ledger
                : await detail(actor, c.groupId);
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
                        decision.queries[index] ?? emptyReadDraft,
                      ),
                );
              }
              clarification = {
                drafts,
                followUp: saved?.drafts ? saved.followUp : decision.followUp,
                failedIndex: 0,
                slots: [],
              };
              const queries = traceSpan(
                "resolution",
                () =>
                  drafts.map((draft, index) => {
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
                  }),
                drafts,
              );
              const results = await Promise.all(
                queries.map(async (q, index) => {
                  clarification.failedIndex = index;
                  return traceSpan(
                    "mcp.call",
                    () =>
                      mcpCall<{ content: string; evidence: any }>(
                        { actor, groupId: c.groupId, scopes: ["read"] },
                        "query_ledger",
                        {
                          groupId: c.groupId,
                          query: q,
                          timezone,
                          ...(channel === "whatsapp"
                            ? { presentation: "whatsapp" }
                            : {}),
                        },
                      ),
                    { query: q },
                    { tool: "query_ledger" },
                  );
                }),
              );
              annotateTrace({
                matching_count: results.reduce(
                  (n, r) => n + (r.evidence?.matchingCount ?? 0),
                  0,
                ),
              });
              queryContext = queries;
              clarification = null;
              answer = traceSpan(
                "render",
                () => results.map((r) => r.content).join("\n\n"),
                results,
              );
              evidence = results.map((r) => r.evidence);
            } catch (error) {
              if (error instanceof AppError) throw error;
              if (clarification)
                clarification.slots = [(error as Error).message];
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
                throw new AppError(
                  409,
                  "Restore this group before adding expenses.",
                );
              const expenseForSplit = decision.expense;
              let allocations;
              try {
                allocations = await traceSpan(
                  "mcp.call",
                  () =>
                    mcpCall<{ userId: string; amount: number }[]>(
                      { actor, groupId: c.groupId, scopes: ["read"] },
                      "calculate_split",
                      { groupId: c.groupId, expense: expenseForSplit },
                    ),
                  expenseForSplit,
                  { tool: "calculate_split" },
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
                payer: d.members.find((m) => m.id === decision.expense.paidBy)
                  ?.name,
                defaults: defaulted,
                expiresAt: new Date(Date.now() + 10 * 60000).toISOString(),
              };
              answer = traceSpan(
                "render",
                () => "Review this expense. Nothing has been saved yet.",
                pending,
                { default_count: defaulted.length },
              );
            } else if (
              channel === "whatsapp" &&
              decision.action === "expenses"
            ) {
              const list = queryLedger(
                d,
                {
                  metric: "list",
                  from: decision.from,
                  to: decision.to,
                  search: decision.search,
                },
                timezone,
                "whatsapp",
              );
              answer = list.content;
              evidence = [list.evidence];
            } else {
              if (decision.from && decision.to && decision.from > decision.to)
                throw new AppError(
                  400,
                  "The start date must precede the end date.",
                );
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
                          (e) =>
                            `${e.date} · ${e.description} · ${money(e.amount)}`,
                        )
                        .join("\n") +
                      (expenses.length > 30
                        ? "\nShowing the first 30. Narrow your dates or search."
                        : "");
            }
          }
          annotateTrace({ action: decision.action });
          const updated = await ConversationModel.findOneAndUpdate(
            {
              _id: c._id,
              actorId: actor,
              version: input.version,
              status: c.status,
            },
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
                expenseDraft,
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
          recordTraceOutput({ answer, pending });
          return {
            id: String(updated._id),
            groupId: updated.groupId,
            messages: updated.messages,
            pending: updated.pending,
            expenseDraft: updated.expenseDraft,
            status: updated.status,
            version: updated.version,
          };
        },
        {
          prompt_version: PROMPT_VERSION,
          model,
        },
        { message: (body as { message?: unknown } | undefined)?.message },
      )
    ).value;
  async function decide(actor: string, conversationId: string, body: unknown) {
    const input = z
      .object({ pendingId: z.uuid(), confirm: z.boolean(), groupId: id })
      .parse(body);
    const c = await owned(actor, conversationId, input.groupId);
    if (c.pending?.id !== input.pendingId)
      throw new AppError(409, "This proposal is no longer current.");
    if (c.pending.groupId !== c.groupId)
      throw new AppError(
        409,
        "This proposal does not belong to this group. Start a new conversation.",
      );
    if (c.status === "saved") return { saved: true };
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
          ...(!input.confirm ? { pending: null, expenseDraft: null } : {}),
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
    if (!input.confirm) return { cancelled: true };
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
      return { saved: true };
    } catch (error) {
      if (!saved)
        await ConversationModel.updateOne(
          { _id: c._id, status: "executing" },
          { $set: { status: "pending" } },
        );
      throw error;
    }
  }
  return { owned, message, decide };
}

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
  const voice = planner ? cloudflareVoice() : undefined;
  app.get(base + "/config", (_req, res) =>
    res.json({ enabled: !!planner, voiceEnabled: !!voice }),
  );
  mountVoice(app, base, voice);
  const assistant = createAssistant(planner);
  app.post(base + "/conversations", async (req, res) => {
    const { groupId } = z.object({ groupId: id }).parse(req.body);
    await member(res.locals.actor, groupId);
    const c = await ConversationModel.create({
      actorId: res.locals.actor,
      groupId,
      channel: "web",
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
      channel: { $ne: "whatsapp" },
      expiresAt: { $gt: new Date() },
    }).sort({ createdAt: -1 });
    res.json(
      c
        ? {
            id: String(c._id),
            groupId: c.groupId,
            messages: c.messages,
            pending: c.pending,
            expenseDraft: c.expenseDraft,
            status: c.status,
            version: c.version,
          }
        : null,
    );
  });
  app.get(base + "/conversations/:id", async (req, res) => {
    const c = await assistant.owned(
      res.locals.actor,
      String(req.params.id),
      req.query.groupId,
    );
    res.json({
      id: String(c._id),
      groupId: c.groupId,
      messages: c.messages,
      pending: c.pending,
      expenseDraft: c.expenseDraft,
      status: c.status,
      version: c.version,
    });
  });
  app.post(base + "/conversations/:id/messages", async (req, res) => {
    res.json(
      await assistant.message(
        res.locals.actor,
        String(req.params.id),
        req.body,
      ),
    );
  });
  app.post(base + "/conversations/:id/decision", async (req, res) => {
    res.json(
      await assistant.decide(res.locals.actor, String(req.params.id), req.body),
    );
  });
}
