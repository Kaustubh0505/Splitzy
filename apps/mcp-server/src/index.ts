import {
  McpServer,
  ResourceTemplate,
} from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import {
  id,
  expenseSchema,
  settlementSchema,
  querySchema,
} from "@splitzy/contracts";
import {
  GroupModel,
  UserModel,
  ConversationModel,
  McpTokenModel,
  plain,
  detail,
  member,
  hash,
  AppError,
  mutate,
} from "@splitzy/application";
import { queryLedger } from "../../../packages/application/src/query-service";
import { allocate } from "@splitzy/expense-core";
import { randomUUID } from "node:crypto";
export type Grant = { actor: string; scopes: string[]; groupId?: string };
export async function tokenGrant(token: string): Promise<Grant> {
  const t = await McpTokenModel.findOne({
    tokenHash: hash(token),
    revoked: false,
    expiresAt: { $gt: new Date() },
  });
  if (!t || !(await UserModel.exists({ _id: t.actorId })))
    throw new AppError(401, "Invalid or expired MCP token.");
  return { actor: t.actorId, scopes: t.scopes };
}
export function buildMcp(authorize: () => Promise<Grant>) {
  const server = new McpServer({ name: "splitzy", version: "0.3.0" });
  async function access(scope = "read", groupId?: string) {
    const grant = await authorize();
    if (!grant.scopes.includes(scope))
      throw new AppError(403, "This token does not grant that scope.");
    if (groupId) {
      id.parse(groupId);
      if (grant.groupId && grant.groupId !== groupId)
        throw new AppError(403, "Open the other group to use its assistant.");
      await member(grant.actor, groupId);
    }
    return grant;
  }
  function tool(
    name: string,
    schema: any,
    fn: (args: any) => Promise<any>,
    write = false,
  ) {
    server.registerTool(
      name,
      {
        description: write
          ? "Stage a proposal for human approval in Splitzy. Does not modify the ledger."
          : `Read authorized Splitzy data: ${name}.`,
        inputSchema: schema,
        annotations: {
          readOnlyHint: !write,
          destructiveHint: false,
          idempotentHint: !write,
          openWorldHint: false,
        },
      },
      async (args: any) => {
        try {
          const value = await fn(args);
          return {
            content: [{ type: "text" as const, text: JSON.stringify(value) }],
          };
        } catch (e) {
          return {
            isError: true,
            content: [
              {
                type: "text" as const,
                text:
                  e instanceof AppError
                    ? e.message
                    : "Invalid request or unavailable data. No ledger change was made.",
              },
            ],
          };
        }
      },
    );
  }
  tool("get_groups", z.object({}), async () => {
    const g = await access();
    return (
      await GroupModel.find({
        members: g.actor,
        ...(g.groupId ? { _id: g.groupId } : {}),
      })
    ).map(plain);
  });
  tool("get_group_details", z.object({ groupId: id }), async ({ groupId }) => {
    const g = await access("read", groupId);
    return detail(g.actor, groupId);
  });
  tool(
    "query_ledger",
    z.object({
      groupId: id,
      query: querySchema,
      timezone: z.string().max(100),
      presentation: z.literal("whatsapp").optional(),
    }),
    async ({ groupId, query, timezone, presentation }) => {
      const g = await access("read", groupId);
      return queryLedger(
        await detail(g.actor, groupId),
        query,
        timezone,
        presentation,
      );
    },
  );
  tool(
    "calculate_split",
    z.object({ groupId: id, expense: expenseSchema }),
    async ({ groupId, expense }) => {
      const g = await access("read", groupId);
      const d = await detail(g.actor, groupId);
      return allocate(expense, d.group.members);
    },
  );

  tool("get_expenses", z.object({ groupId: id }), async ({ groupId }) => {
    const g = await access("read", groupId);
    return (await detail(g.actor, groupId)).expenses;
  });
  tool("get_group_balances", z.object({ groupId: id }), async ({ groupId }) => {
    const g = await access("read", groupId);
    return (await detail(g.actor, groupId)).balances;
  });
  tool(
    "get_settlement_history",
    z.object({ groupId: id }),
    async ({ groupId }) => {
      const g = await access("read", groupId);
      return (await detail(g.actor, groupId)).settlements;
    },
  );
  tool(
    "optimize_settlement",
    z.object({ groupId: id }),
    async ({ groupId }) => {
      const g = await access("read", groupId);
      return {
        suggestions: (await detail(g.actor, groupId)).transfers,
        note: "Suggested transfers, not original pairwise debts or a guaranteed mathematical minimum.",
      };
    },
  );
  async function propose(args: any, operation: string) {
    const grant = await access("write", args.groupId);
    const d = await detail(grant.actor, args.groupId);
    if (d.group.archived) throw new AppError(409, "Restore this group first.");
    let previous: any;
    let expense = args.expense,
      shares: any[] = [],
      payer = "";
    if (operation === "create_expense" || operation === "update_expense") {
      shares = allocate(expense, d.group.members).map((a) => ({
        name: d.members.find((m) => m.id === a.userId)?.name,
        amount: a.amount,
      }));
      payer = d.members.find((m) => m.id === expense.paidBy)?.name ?? "";
    }
    if (operation === "update_expense" || operation === "reverse_expense") {
      const original = d.expenses.find((e) => e.id === args.expenseId);
      previous = original
        ? {
            description: original.description,
            amount: original.amount,
            date: original.date,
          }
        : undefined;
      if (!original) throw new AppError(404, "Expense not found.");
      if (original.createdBy !== grant.actor && d.group.ownerId !== grant.actor)
        throw new AppError(
          403,
          "Only the creator or owner can change this expense.",
        );
      if (original.version !== args.version)
        throw new AppError(409, "Expense changed; refresh first.");
      if (operation === "reverse_expense") {
        expense = original;
        shares = original.allocations.map((a) => ({
          name: d.members.find((m) => m.id === a.userId)?.name,
          amount: a.amount,
        }));
        payer = d.members.find((m) => m.id === expense.paidBy)?.name ?? "";
      }
    }
    if (operation === "record_settlement") {
      const max = Math.min(
        -(d.balances[grant.actor] ?? 0),
        d.balances[args.payment.to] ?? 0,
      );
      if (
        args.payment.to === grant.actor ||
        !d.group.members.includes(args.payment.to) ||
        args.payment.amount > max
      )
        throw new AppError(
          400,
          "Choose an active receiver and an amount within the outstanding balance.",
        );
      expense = {
        description:
          "Record payment to " +
          (d.members.find((m) => m.id === args.payment.to)?.name ?? "member"),
        amount: args.payment.amount,
        date: args.payment.date,
        category: "Other",
      };
      payer = d.members.find((m) => m.id === grant.actor)?.name ?? "";
      shares = [];
    }
    const pending = {
      id: randomUUID(),
      operation,
      previous,
      groupId: args.groupId,
      groupName: d.group.name,
      expense,
      payer,
      shares,
      payload: args,
      expiresAt: new Date(Date.now() + 600000).toISOString(),
    };
    return mutate(
      grant.actor,
      "mcp-proposal:" + args.requestId,
      { operation, args },
      async (session) => {
        const [c] = await ConversationModel.create(
          [
            {
              actorId: grant.actor,
              groupId: args.groupId,
              status: "pending",
              pending,
              messages: [
                {
                  role: "assistant",
                  content:
                    "An MCP client proposed a change. Review it before confirming. Recording a payment does not move money.",
                },
              ],
              expiresAt: new Date(Date.now() + 30 * 86400000),
            },
          ],
          { session },
        );
        return {
          conversationId: String(c._id),
          pendingId: pending.id,
          approvalRequired: true,
          instructions:
            "Open this group in Splitzy and choose Ask Splitzy to review and confirm. MCP cannot approve proposals.",
        };
      },
    );
  }
  tool(
    "create_expense",
    z.object({
      groupId: id,
      requestId: z.string().uuid(),
      expense: expenseSchema,
    }),
    (a) => propose(a, "create_expense"),
    true,
  );
  tool(
    "update_expense",
    z.object({
      groupId: id,
      requestId: z.string().uuid(),
      expenseId: id,
      version: z.number().int().positive(),
      expense: expenseSchema,
    }),
    (a) => propose(a, "update_expense"),
    true,
  );
  tool(
    "reverse_expense",
    z.object({
      groupId: id,
      requestId: z.string().uuid(),
      expenseId: id,
      version: z.number().int().positive(),
    }),
    (a) => propose(a, "reverse_expense"),
    true,
  );
  tool(
    "record_settlement",
    z.object({
      groupId: id,
      requestId: z.string().uuid(),
      payment: settlementSchema,
    }),
    (a) => propose(a, "record_settlement"),
    true,
  );
  server.registerResource(
    "my-groups",
    "splitzy://users/me/groups",
    {},
    async (uri) => {
      const g = await access();
      const groups = await GroupModel.find({
        members: g.actor,
        ...(g.groupId ? { _id: g.groupId } : {}),
      });
      return {
        contents: [
          {
            uri: uri.href,
            mimeType: "application/json",
            text: JSON.stringify(groups.map(plain)),
          },
        ],
      };
    },
  );
  for (const kind of ["details", "expenses", "balances"]) {
    server.registerResource(
      "group-" + kind,
      new ResourceTemplate(`splitzy://groups/{groupId}/${kind}`, {
        list: undefined,
      }),
      {},
      async (uri, vars) => {
        const gid = id.parse(vars.groupId);
        const g = await access("read", gid);
        const d = await detail(g.actor, gid);
        return {
          contents: [
            {
              uri: uri.href,
              mimeType: "application/json",
              text: JSON.stringify(
                kind === "details"
                  ? d
                  : kind === "expenses"
                    ? d.expenses
                    : d.balances,
              ),
            },
          ],
        };
      },
    );
  }
  server.registerPrompt(
    "review_group_spending",
    {
      description: "Review spending using permission-checked query tools.",
      argsSchema: { groupId: z.string() },
    },
    async ({ groupId }) => {
      await access("read", groupId);
      return {
        messages: [
          {
            role: "user",
            content: {
              type: "text",
              text: `Use query_ledger for group ${groupId} to summarize spending and category totals. Cite returned counts and dates; never calculate with guessed records. Writes require Splitzy review.`,
            },
          },
        ],
      };
    },
  );
  for (const [name, instruction] of Object.entries({
    analyze_group_expenses:
      "Analyze expenses using query_ledger and report exact totals and sources.",
    generate_monthly_summary:
      "Use a date-filtered query_ledger summary for this month; display the resolved range.",
    review_pending_balances:
      "Use get_group_balances to review current net balances, including repayments.",
    suggest_settlement_plan:
      "Use optimize_settlement for suggested transfers; do not claim original pairwise debt or guaranteed minimum transaction count.",
  })) {
    server.registerPrompt(
      name,
      { argsSchema: { groupId: z.string() } },
      async ({ groupId }) => {
        await access("read", groupId);
        return {
          messages: [
            {
              role: "user",
              content: {
                type: "text",
                text: `Group ${groupId}. ${instruction}`,
              },
            },
          ],
        };
      },
    );
  }
  return server;
}
