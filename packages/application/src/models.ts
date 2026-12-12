import mongoose, { Schema } from "mongoose";
const options = { timestamps: true, versionKey: false } as const;
const str = { type: String, required: true };
const model = (
  name: string,
  definition: Record<string, any>,
  indexes: {
    fields: Record<string, 1 | -1>;
    options?: Record<string, any>;
  }[] = [],
) => {
  const schema = new Schema(definition, options);
  for (const i of indexes) schema.index(i.fields, i.options);
  return mongoose.models[name] ?? mongoose.model(name, schema);
};
export const UserModel = model(
  "User",
  {
    name: str,
    email: { ...str, unique: true },
    passwordHash: { type: String, select: false },
    googleSub: { type: String, select: false },
    timezone: { type: String, default: "Asia/Kolkata" },
  },
  [
    {
      fields: { googleSub: 1 },
      options: {
        unique: true,
        partialFilterExpression: { googleSub: { $type: "string" } },
      },
    },
  ],
);
export const GroupModel = model("Group", {
  name: str,
  description: String,
  kind: String,
  ownerId: str,
  members: [String],
  archived: { type: Boolean, default: false },
  version: { type: Number, default: 1 },
  demo: { type: Boolean, default: false },
});
export const ExpenseModel = model(
  "Expense",
  {
    groupId: str,
    description: str,
    amount: Number,
    currency: String,
    paidBy: str,
    date: String,
    category: String,
    parts: [Schema.Types.Mixed],
    allocations: [Schema.Types.Mixed],
    createdBy: str,
    version: { type: Number, default: 1 },
    reversed: { type: Boolean, default: false },
  },
  [{ fields: { groupId: 1, date: -1 } }],
);
export const SettlementModel = model("Settlement", {
  groupId: str,
  from: str,
  to: str,
  amount: Number,
  date: String,
  note: String,
  createdBy: str,
  version: { type: Number, default: 1 },
  reversed: { type: Boolean, default: false },
});
export const AuditModel = model(
  "Audit",
  {
    groupId: str,
    actorId: str,
    action: str,
    entityId: str,
    before: Schema.Types.Mixed,
    after: Schema.Types.Mixed,
  },
  [{ fields: { groupId: 1, createdAt: -1 } }],
);
export const OperationModel = model(
  "Operation",
  { actorId: str, key: str, hash: str, result: Schema.Types.Mixed },
  [{ fields: { actorId: 1, key: 1 }, options: { unique: true } }],
);
export const InviteModel = model("Invite", {
  groupId: str,
  tokenHash: { ...str, unique: true },
  expiresAt: Date,
  revoked: { type: Boolean, default: false },
  usedBy: String,
});
export const SessionModel = model(
  "Session",
  {
    userId: str,
    tokenHash: { ...str, unique: true },
    expiresAt: Date,
    revoked: { type: Boolean, default: false },
    family: str,
    authVersion: { type: Number, default: 0 },
  },
  [{ fields: { expiresAt: 1 }, options: { expireAfterSeconds: 0 } }],
);
export const OAuthAttemptModel = model(
  "OAuthAttempt",
  {
    stateHash: { ...str, unique: true },
    bindingHash: str,
    nonceHash: { ...str, select: false },
    verifier: { ...str, select: false },
    redirectUri: str,
    origin: str,
    returnTo: str,
    intent: str,
    entryPath: String,
    actorId: String,
    sessionFamily: String,
    expiresAt: Date,
  },
  [{ fields: { expiresAt: 1 }, options: { expireAfterSeconds: 0 } }],
);
export const GoogleConfirmationModel = model(
  "GoogleConfirmation",
  {
    tokenHash: { ...str, unique: true },
    origin: str,
    actorId: str,
    email: str,
    googleSub: str,
    returnTo: str,
    expiresAt: Date,
  },
  [{ fields: { expiresAt: 1 }, options: { expireAfterSeconds: 0 } }],
);
export const ConversationModel = model(
  "Conversation",
  {
    actorId: str,
    groupId: { type: String, immutable: true },
    channel: { type: String, immutable: true },
    queryContext: [Schema.Types.Mixed],
    expenseDraft: Schema.Types.Mixed,
    clarification: Schema.Types.Mixed,
    version: { type: Number, default: 0 },
    messages: [Schema.Types.Mixed],
    pending: Schema.Types.Mixed,
    status: { type: String, default: "idle" },
    expiresAt: Date,
  },
  [
    { fields: { actorId: 1, groupId: 1, createdAt: -1 } },
    { fields: { expiresAt: 1 }, options: { expireAfterSeconds: 0 } },
  ],
);
export const McpTokenModel = model(
  "McpToken",
  {
    actorId: str,
    name: str,
    tokenHash: { ...str, unique: true, select: false },
    scopes: [String],
    revoked: { type: Boolean, default: false },
    expiresAt: Date,
  },
  [{ fields: { expiresAt: 1 }, options: { expireAfterSeconds: 0 } }],
);
export const WhatsAppChatModel = model(
  "WhatsAppChat",
  {
    _id: String,
    actorId: String,
    addresses: [String],
    groupId: String,
    onboarding: String,
    inviteHash: String,
    loginRequest: String,
    loginFailures: Number,
    awaitingGroupName: Boolean,
  },
  [
    { fields: { addresses: 1 }, options: { unique: true } },
    {
      fields: { actorId: 1 },
      options: {
        unique: true,
        partialFilterExpression: { actorId: { $type: "string" } },
      },
    },
  ],
);
const whatsappExpiry = {
  fields: { expiresAt: 1 as const },
  options: { expireAfterSeconds: 0 },
};
export const WhatsAppChallengeModel = model(
  "WhatsAppChallenge",
  {
    _id: String,
    proofHash: str,
    approvalHash: str,
    device: Boolean,
    // Distinguish old browser login codes from account-linking challenges until TTL cleanup.
    devicePhoneHash: String,
    consumedAt: Date,
    linkActor: String,
    actorId: String,
    chatId: String,
    expiresAt: Date,
  },
  [
    whatsappExpiry,
    {
      fields: { approvalHash: 1 },
      options: {
        unique: true,
        partialFilterExpression: { device: true },
      },
    },
  ],
);
export const WhatsAppEventModel = model(
  "WhatsAppEvent",
  {
    _id: String,
    expiresAt: Date,
  },
  [whatsappExpiry],
);
export const WhatsAppPreviewModel = model(
  "WhatsAppPreview",
  {
    _id: String,
    conversationId: str,
    proposalId: str,
    buttonKey: String,
    groupId: str,
    label: str,
    expiresAt: Date,
  },
  [whatsappExpiry, { fields: { buttonKey: 1 }, options: { sparse: true } }],
);
export const models = [
  McpTokenModel,
  UserModel,
  GroupModel,
  ExpenseModel,
  SettlementModel,
  AuditModel,
  OperationModel,
  InviteModel,
  SessionModel,
  OAuthAttemptModel,
  GoogleConfirmationModel,
  ConversationModel,
  WhatsAppChatModel,
  WhatsAppChallengeModel,
  WhatsAppEventModel,
  WhatsAppPreviewModel,
];
export function plain(doc: any): any {
  if (!doc) return doc;
  const obj = doc.toObject ? doc.toObject() : doc;
  return JSON.parse(
    JSON.stringify({
      ...obj,
      id: String(obj._id),
      _id: undefined,
      email: obj.email?.endsWith("@whatsapp.invalid") ? "" : obj.email,
      passwordHash: undefined,
      googleSub: undefined,
      tokenHash: undefined,
      __v: undefined,
    }),
  );
}
