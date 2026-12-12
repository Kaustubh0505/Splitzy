import mongoose, { type ClientSession } from "mongoose";
import { createHash, randomBytes } from "node:crypto";
import { allocate, balances, simplify } from "@splitzy/expense-core";
import {
  expenseSchema,
  groupSchema,
  settlementSchema,
  type GroupDetail,
} from "@splitzy/contracts";
import {
  GroupModel,
  UserModel,
  ExpenseModel,
  SettlementModel,
  AuditModel,
  OperationModel,
  InviteModel,
  plain,
} from "./models";
export * from "./models";
export * from "./database";
export class AppError extends Error {
  constructor(
    public status: number,
    message: string,
    public code = "VALIDATION",
  ) {
    super(message);
  }
}
export const hash = (value: string) =>
  createHash("sha256").update(value).digest("hex");
export async function member(
  actor: string,
  groupId: string,
  session?: ClientSession,
) {
  const g = await GroupModel.findOne({ _id: groupId, members: actor }).session(
    session ?? null,
  );
  if (!g)
    throw new AppError(
      404,
      "Group not found or you do not have access.",
      "NOT_FOUND",
    );
  return g;
}
function owner(actor: string, g: any) {
  if (g.ownerId !== actor)
    throw new AppError(403, "Only the group owner can do that.", "FORBIDDEN");
}
async function audit(
  session: ClientSession,
  actorId: string,
  groupId: string,
  action: string,
  entityId: string,
  before: any,
  after: any,
) {
  await AuditModel.create(
    [
      {
        actorId,
        groupId,
        action,
        entityId,
        before: before ? plain(before) : undefined,
        after: after ? plain(after) : undefined,
      },
    ],
    { session },
  );
}
export async function mutate(
  actor: string,
  key: string,
  payload: unknown,
  fn: (session: ClientSession) => Promise<any>,
) {
  if (!key || key.length < 8 || key.length > 160)
    throw new AppError(
      400,
      "An Idempotency-Key of 8–160 characters is required.",
    );
  const digest = hash(JSON.stringify(payload));
  const session = await mongoose.startSession();
  const existing = async () => {
    const op = await OperationModel.findOne({ actorId: actor, key });
    if (op && op.hash !== digest)
      throw new AppError(
        409,
        "This operation key was used for different data.",
        "CONFLICT",
      );
    return op;
  };
  try {
    const op = await existing();
    if (op) return op.result;
    let result: any;
    await session.withTransaction(async () => {
      const old = await OperationModel.findOne({ actorId: actor, key }).session(
        session,
      );
      if (old) {
        if (old.hash !== digest)
          throw new AppError(409, "Operation key conflict.", "CONFLICT");
        result = old.result;
        return;
      }
      result = await fn(session);
      await OperationModel.create(
        [{ actorId: actor, key, hash: digest, result }],
        { session },
      );
    });
    return result;
  } catch (e: any) {
    if (e.code === 11000) {
      const op = await existing();
      if (op) return op.result;
    }
    throw e;
  } finally {
    await session.endSession();
  }
}
async function lockGroup(
  actor: string,
  groupId: string,
  session: ClientSession,
  allowArchived = false,
) {
  const g = await member(actor, groupId, session);
  if (g.archived && !allowArchived)
    throw new AppError(
      409,
      "This group is archived. Restore it before making changes.",
      "CONFLICT",
    );
  await GroupModel.updateOne(
    { _id: groupId },
    { $inc: { version: 1 } },
    { session },
  );
  return g;
}
export async function detail(
  actor: string,
  groupId: string,
): Promise<GroupDetail> {
  const g = await member(actor, groupId);
  const [expenses, settlements, logs, invitations] = await Promise.all([
    ExpenseModel.find({ groupId }).sort({ date: -1, createdAt: -1 }),
    SettlementModel.find({ groupId }).sort({ createdAt: -1 }),
    AuditModel.find({ groupId }).sort({ createdAt: -1 }).limit(200),
    g.ownerId === actor ? InviteModel.find({ groupId }) : Promise.resolve([]),
  ]);
  const historical = [
    ...new Set([
      ...g.members,
      ...expenses.flatMap((e: any) => [
        e.paidBy,
        ...e.allocations.map((a: any) => a.userId),
      ]),
      ...settlements.flatMap((s: any) => [s.from, s.to]),
    ]),
  ];
  const users = await UserModel.find({ _id: { $in: historical } });
  const net = balances(
    historical as string[],
    expenses.map(plain),
    settlements.map(plain),
  );
  return {
    group: plain(g),
    members: users.map(plain),
    expenses: expenses.map(plain),
    settlements: settlements.map(plain),
    audit: logs.map(plain),
    balances: net,
    transfers: simplify(net),
    invitations: invitations.map((i: any) => ({
      id: String(i._id),
      expiresAt: i.expiresAt.toISOString(),
      revoked: i.revoked,
      used: !!i.usedBy,
    })),
  };
}
export async function createGroup(actor: string, input: unknown, key: string) {
  const data = groupSchema.parse(input);
  return mutate(
    actor,
    key,
    { action: "group.create", data },
    async (session) => {
      const [g] = await GroupModel.create(
        [{ ...data, ownerId: actor, members: [actor] }],
        { session },
      );
      await audit(
        session,
        actor,
        String(g._id),
        "group.created",
        String(g._id),
        null,
        g,
      );
      return plain(g);
    },
  );
}
export async function changeGroup(
  actor: string,
  groupId: string,
  input: {
    version: number;
    name?: string;
    description?: string;
    archived?: boolean;
  },
  key: string,
) {
  return mutate(
    actor,
    key,
    { action: "group.update", groupId, input },
    async (session) => {
      const g = await lockGroup(actor, groupId, session, true);
      owner(actor, g);
      if (g.version !== input.version)
        throw new AppError(
          409,
          "The group changed. Refresh and try again.",
          "CONFLICT",
        );
      const update = { ...input, version: undefined };
      const after = await GroupModel.findByIdAndUpdate(
        groupId,
        {
          $set: Object.fromEntries(
            Object.entries(update).filter(([, v]) => v !== undefined),
          ),
        },
        { session, new: true },
      );
      await audit(session, actor, groupId, "group.updated", groupId, g, after);
      return plain(after);
    },
  );
}
export async function createExpense(
  actor: string,
  groupId: string,
  input: unknown,
  key: string,
) {
  const data = expenseSchema.parse(input);
  return mutate(
    actor,
    key,
    { action: "expense.create", groupId, data },
    async (session) => {
      const g = await lockGroup(actor, groupId, session);
      const allocations = allocate(data, g.members);
      const [e] = await ExpenseModel.create(
        [{ ...data, allocations, groupId, createdBy: actor }],
        { session },
      );
      await audit(
        session,
        actor,
        groupId,
        "expense.created",
        String(e._id),
        null,
        e,
      );
      return plain(e);
    },
  );
}
export async function changeExpense(
  actor: string,
  groupId: string,
  expenseId: string,
  input: {
    version: number;
    expense?: unknown;
    reverse?: boolean;
    restore?: boolean;
  },
  key: string,
) {
  return mutate(
    actor,
    key,
    { action: "expense.update", groupId, expenseId, input },
    async (session) => {
      const g = await lockGroup(actor, groupId, session);
      const e = await ExpenseModel.findOne({ _id: expenseId, groupId }).session(
        session,
      );
      if (!e) throw new AppError(404, "Expense not found.", "NOT_FOUND");
      if (e.createdBy !== actor && g.ownerId !== actor)
        throw new AppError(
          403,
          "Only the creator or group owner can change this expense.",
          "FORBIDDEN",
        );
      if (e.allocations.some((a: any) => !g.members.includes(a.userId)))
        throw new AppError(
          409,
          "Reinvite former participants before changing this historical expense.",
          "CONFLICT",
        );
      if (e.version !== input.version)
        throw new AppError(
          409,
          "This expense changed. Reload it before editing.",
          "CONFLICT",
        );
      let update: any;
      if (input.reverse) {
        if (e.reversed)
          throw new AppError(409, "This expense is already reversed.");
        update = { reversed: true };
      } else if (input.restore) {
        if (!e.reversed)
          throw new AppError(409, "This expense is already active.");
        allocate(plain(e), g.members);
        update = { reversed: false };
      } else {
        if (e.reversed)
          throw new AppError(409, "Restore this expense before editing.");
        const data = expenseSchema.parse(input.expense);
        update = { ...data, allocations: allocate(data, g.members) };
      }
      const after = await ExpenseModel.findByIdAndUpdate(
        expenseId,
        { $set: update, $inc: { version: 1 } },
        { session, new: true },
      );
      await audit(
        session,
        actor,
        groupId,
        input.reverse
          ? "expense.reversed"
          : input.restore
            ? "expense.restored"
            : "expense.updated",
        expenseId,
        e,
        after,
      );
      return plain(after);
    },
  );
}
export async function recordSettlement(
  actor: string,
  groupId: string,
  input: unknown,
  key: string,
) {
  const data = settlementSchema.parse(input);
  return mutate(
    actor,
    key,
    { action: "settlement.create", groupId, data },
    async (session) => {
      const g = await lockGroup(actor, groupId, session);
      if (data.to === actor || !g.members.includes(data.to))
        throw new AppError(
          400,
          "Choose another active member as the receiver.",
        );
      const expenses = await ExpenseModel.find({ groupId }).session(session),
        settlements = await SettlementModel.find({ groupId }).session(session);
      const net = balances(
        g.members,
        expenses.map(plain),
        settlements.map(plain),
      );
      if (
        (net[actor] ?? 0) >= 0 ||
        (net[data.to] ?? 0) <= 0 ||
        data.amount > Math.min(-net[actor], net[data.to])
      )
        throw new AppError(
          400,
          "Payment must be within your amount owed and the receiver’s amount receivable.",
        );
      const [s] = await SettlementModel.create(
        [{ ...data, groupId, from: actor, createdBy: actor }],
        { session },
      );
      await audit(
        session,
        actor,
        groupId,
        "payment.recorded",
        String(s._id),
        null,
        s,
      );
      return plain(s);
    },
  );
}
export async function reverseSettlement(
  actor: string,
  groupId: string,
  settlementId: string,
  version: number,
  key: string,
) {
  return mutate(
    actor,
    key,
    { action: "settlement.reverse", groupId, settlementId, version },
    async (session) => {
      const g = await lockGroup(actor, groupId, session);
      const s = await SettlementModel.findOne({
        _id: settlementId,
        groupId,
      }).session(session);
      if (!s) throw new AppError(404, "Payment not found.");
      if (s.createdBy !== actor && g.ownerId !== actor)
        throw new AppError(
          403,
          "Only the recorder or group owner can reverse this payment.",
        );
      if (!g.members.includes(s.from) || !g.members.includes(s.to))
        throw new AppError(
          409,
          "Reinvite former participants before reversing this historical payment.",
          "CONFLICT",
        );
      if (s.version !== version || s.reversed)
        throw new AppError(
          409,
          "This payment changed. Refresh and try again.",
          "CONFLICT",
        );
      const after = await SettlementModel.findByIdAndUpdate(
        settlementId,
        { $set: { reversed: true }, $inc: { version: 1 } },
        { session, new: true },
      );
      await audit(
        session,
        actor,
        groupId,
        "payment.reversed",
        settlementId,
        s,
        after,
      );
      return plain(after);
    },
  );
}
export async function invite(actor: string, groupId: string, key: string) {
  return mutate(
    actor,
    key,
    { action: "invite.create", groupId },
    async (session) => {
      const g = await lockGroup(actor, groupId, session);
      owner(actor, g);
      const token = randomBytes(32).toString("hex");
      const [i] = await InviteModel.create(
        [
          {
            groupId,
            tokenHash: hash(token),
            expiresAt: new Date(Date.now() + 7 * 86400000),
          },
        ],
        { session },
      );
      await audit(
        session,
        actor,
        groupId,
        "invitation.created",
        String(i._id),
        null,
        { ...plain(i), token: undefined },
      );
      return { id: String(i._id), token, expiresAt: i.expiresAt };
    },
  );
}
export async function revokeInvite(
  actor: string,
  groupId: string,
  inviteId: string,
  key: string,
) {
  return mutate(
    actor,
    key,
    { action: "invite.revoke", groupId, inviteId },
    async (session) => {
      const g = await lockGroup(actor, groupId, session);
      owner(actor, g);
      const i = await InviteModel.findOne({ _id: inviteId, groupId }).session(
        session,
      );
      if (!i) throw new AppError(404, "Invitation not found.");
      i.revoked = true;
      await i.save({ session });
      await audit(
        session,
        actor,
        groupId,
        "invitation.revoked",
        inviteId,
        null,
        i,
      );
      return { ok: true };
    },
  );
}
export async function acceptInvite(actor: string, token: string, key: string) {
  return mutate(
    actor,
    key,
    { action: "invite.accept", tokenHash: hash(token) },
    async (session) => {
      return joinInvitedGroup(actor, hash(token), session);
    },
  );
}
export async function joinInvitedGroup(
  actor: string,
  tokenHash: string,
  session: ClientSession,
) {
  const i = await InviteModel.findOne({ tokenHash }).session(session);
  if (!i || i.revoked || i.usedBy || i.expiresAt.getTime() < Date.now())
    throw new AppError(
      410,
      "This invitation has expired or was already used. Ask the owner for a new link.",
    );
  const g = await GroupModel.findById(i.groupId).session(session);
  if (!g || g.archived) throw new AppError(409, "This group is unavailable.");
  if (g.members.length >= 50 && !g.members.includes(actor))
    throw new AppError(400, "This group already has 50 members.");
  await GroupModel.updateOne(
    { _id: g._id },
    { $addToSet: { members: actor }, $inc: { version: 1 } },
    { session },
  );
  i.usedBy = actor;
  await i.save({ session });
  await audit(
    session,
    actor,
    String(g._id),
    "member.joined",
    actor,
    null,
    null,
  );
  return { groupId: String(g._id) };
}
export async function removeMember(
  actor: string,
  groupId: string,
  userId: string,
  key: string,
) {
  return mutate(
    actor,
    key,
    { action: "member.remove", groupId, userId },
    async (session) => {
      const g = await lockGroup(actor, groupId, session);
      owner(actor, g);
      if (userId === g.ownerId)
        throw new AppError(400, "The owner cannot be removed.");
      if (!g.members.includes(userId))
        throw new AppError(404, "Member not found.");
      const expenses = await ExpenseModel.find({ groupId }).session(session),
        settlements = await SettlementModel.find({ groupId }).session(session);
      if (
        balances(g.members, expenses.map(plain), settlements.map(plain))[
          userId
        ] !== 0
      )
        throw new AppError(
          409,
          "Settle this member’s balance before removing them.",
        );
      await GroupModel.updateOne(
        { _id: groupId },
        { $pull: { members: userId } },
        { session },
      );
      await audit(
        session,
        actor,
        groupId,
        "member.removed",
        userId,
        null,
        null,
      );
      return { ok: true };
    },
  );
}
