import { randomBytes, randomUUID } from "node:crypto";
import mongoose from "mongoose";
import {
  AppError,
  ConversationModel,
  GroupModel,
  InviteModel,
  UserModel,
  WhatsAppChallengeModel,
  WhatsAppChatModel,
  WhatsAppEventModel,
  WhatsAppPreviewModel,
  createGroup,
  hash,
  invite,
  joinInvitedGroup,
} from "../../../packages/application/src";
import { createAssistant, type Planner } from "../../api/src/assistant";
import {
  deviceApprovalHash,
  deviceLoginCodePattern,
  legacyWhatsAppChallengeFilter,
  whatsappLink,
} from "../../api/src/whatsapp-auth";
import type { IncomingText } from "./incoming";
import { commandButton, readReplyButton, type ReplyButton } from "./buttons";
import { groupNameReply, isPlainReply, whatsappIntent } from "./intent";

const money = (paise: number) => "₹" + (paise / 100).toFixed(2);
const welcome =
  "Welcome to Splitzy. Tap an option, or send NEW to create an account or LINK to connect an existing one.";
const welcomeButtons = [
  commandButton("new", "Create account"),
  commandButton("link", "Link account"),
];
const createButton = commandButton("create", "Create group");
const cancelCreateButton = commandButton("cancel-create", "Cancel");
const groupsButton = commandButton("groups", "My groups");
const previewButton = commandButton("preview", "Show preview");
const inviteButton = (groupId: string): ReplyButton => ({
  id: "splitzy:invite:" + groupId,
  text: "Invite a friend",
});
const help =
  "Try “I want to make a new group”, “show my groups”, or “invite a friend”. In a group, ask “what do I owe?” or send “add 500 for dinner”.";
const scopeHelp = "I can help with Splitzy groups and shared expenses. " + help;
const groupNamePrompt =
  "What would you like to call the group? Send its name, say “Call it Goa Trip”, or tap Cancel.";
const expiredInvite =
  "This invitation is unavailable. Ask the owner for a new link.";

type ExpensePreview = {
  id: string;
  operation?: string;
  expense: { description: string; amount: number; date: string };
  payer: string;
  shares: { name: string; amount: number }[];
  expiresAt: string;
};

export function createWhatsAppBot(options: {
  send: (
    chatId: string,
    text: string,
    buttons?: ReplyButton[],
  ) => Promise<string>;
  number: () => string | undefined;
  webOrigin: string;
  planner?: Planner;
  deviceLoginSecret?: string;
}) {
  const assistant = createAssistant(options.planner, "whatsapp");

  async function handle(message: IncomingText) {
    const button = message.buttonId
      ? readReplyButton(message.buttonId)
      : undefined;
    if (message.buttonId && !button) return;
    const text = button?.command ?? message.text;
    const intent = button ? undefined : whatsappIntent(text);
    const addresses = (message.senderIds ?? [message.chatId]).map(hash);
    const existing = await WhatsAppChatModel.find({
      addresses: { $in: addresses },
    }).limit(2);
    if (existing.length > 1) {
      console.error(
        "WhatsApp identity addresses resolved to different Splitzy accounts.",
      );
      return;
    }
    const chatId = existing[0]?._id ?? addresses[0];
    const eventId = hash(JSON.stringify([chatId, message.messageId]));
    const reply = (text: string, buttons?: ReplyButton[]) =>
      options.send(message.chatId, text, buttons);
    const previewKey = (id: string) => hash(JSON.stringify([chatId, id]));
    const buttonKey = (id: string) => previewKey("button:" + id);
    try {
      await WhatsAppEventModel.create({
        _id: eventId,
        expiresAt: new Date(Date.now() + 7 * 86400_000),
      });
    } catch (error) {
      if ((error as { code?: number }).code === 11000) return;
      throw error;
    }

    try {
      const chat = await WhatsAppChatModel.findOneAndUpdate(
        { _id: chatId },
        { $addToSet: { addresses: { $each: addresses } } },
        { upsert: true, new: true },
      );
      const [, command, value] = /^(\S+)(?:\s+([\s\S]+))?$/.exec(text) ?? [];
      const verb = command?.toUpperCase();
      const actor: string | undefined = chat.actorId;
      const joinButtons = (tokenHash: string): ReplyButton[] => [
        { id: "splitzy:join:" + tokenHash, text: "Join group" },
        { id: "splitzy:decline:" + tokenHash, text: "Decline" },
      ];
      if (button?.inviteHash && button.inviteHash !== chat.inviteHash)
        return await reply(
          "This invitation is no longer active in this chat. Open the invite link again.",
        );

      if (options.deviceLoginSecret && /^SZ(?:-|\s|$)/i.test(text)) {
        const invalid =
          "That code is invalid, expired, or already used. Get a new code on the Splitzy sign-in page.";
        if (!deviceLoginCodePattern.test(text)) return await reply(invalid);
        if (!actor)
          return await reply(
            "Create or link your Splitzy account here, then send the code again.",
            welcomeButtons,
          );
        const claimed = await WhatsAppChallengeModel.findOneAndUpdate(
          {
            device: true,
            approvalHash: deviceApprovalHash(options.deviceLoginSecret, text),
            chatId: { $exists: false },
            expiresAt: { $gt: new Date() },
          },
          { $set: { chatId, actorId: actor } },
        );
        if (!claimed) return await reply(invalid);
        return await reply(
          "Approved. Open Splitzy in the browser where you requested the code.",
        );
      }

      if (verb === "LOGIN" && value && /^[\w-]{32}$/.test(value)) {
        const request = await WhatsAppChallengeModel.findOne({
          _id: hash(value),
          ...legacyWhatsAppChallengeFilter,
          expiresAt: { $gt: new Date() },
          chatId: { $exists: false },
        });
        if (!request)
          return await reply(
            "This web request expired. Start again in Splitzy.",
          );
        if (!actor && !request.linkActor)
          return await reply(welcome, welcomeButtons);
        if (actor && request.linkActor)
          return await reply(
            "This WhatsApp account is already connected. Use Continue with WhatsApp on the website.",
          );
        if (chat.loginRequest !== hash(value)) {
          chat.loginRequest = hash(value);
          chat.loginFailures = 0;
          await chat.save();
        }
        return await reply(
          "If you started this request on the Splitzy website, send the six-digit code shown in that browser tab.",
        );
      }
      const approvalCode =
        verb === "APPROVE"
          ? value
          : chat.loginRequest && /^\d{6}$/.test(text)
            ? text
            : undefined;
      if (verb === "APPROVE" || approvalCode) {
        if (!chat.loginRequest)
          return await reply(
            "Open WhatsApp from your Splitzy browser tab and send the prepared LOGIN message first. Then send the code from that tab.",
          );
        if (
          !approvalCode ||
          !/^\d{6}$/.test(approvalCode) ||
          chat.loginFailures >= 5
        )
          return await reply(
            "Send the six-digit code from your Splitzy browser tab. If the request expired, start a new one.",
          );
        const claimed = await WhatsAppChallengeModel.findOneAndUpdate(
          {
            _id: chat.loginRequest,
            ...legacyWhatsAppChallengeFilter,
            approvalHash: hash(chat.loginRequest + approvalCode),
            expiresAt: { $gt: new Date() },
            chatId: { $exists: false },
            linkActor: actor ? { $exists: false } : { $type: "string" },
          },
          { $set: { chatId, ...(actor ? { actorId: actor } : {}) } },
        );
        if (!claimed) {
          chat.loginFailures = (chat.loginFailures ?? 0) + 1;
          await chat.save();
          return await reply(
            "The approval code is incorrect or expired. Check the browser code or start a new request.",
          );
        }
        chat.loginRequest = undefined;
        await chat.save();
        return await reply("Approved. Return to your Splitzy browser tab.");
      }

      if (verb === "JOIN" && value) {
        if (!/^[a-f0-9]{64}$/i.test(value)) return await reply(expiredInvite);
        const tokenHash = hash(value.toLowerCase());
        const entry = await InviteModel.findOne({
          tokenHash,
          revoked: false,
          usedBy: { $exists: false },
          expiresAt: { $gt: new Date() },
        });
        const group = entry
          ? await GroupModel.findOne({ _id: entry.groupId, archived: false })
          : null;
        if (!group) return await reply(expiredInvite);
        chat.inviteHash = tokenHash;
        chat.onboarding = "accept";
        await chat.save();
        return await reply(
          `You’re invited to ${group.name}. Tap Join group or Decline. You can also send JOIN or CANCEL.`,
          joinButtons(tokenHash),
        );
      }
      if (
        verb === "CANCEL" &&
        !message.quotedMessageId &&
        !button?.previewRef &&
        chat.onboarding
      ) {
        chat.inviteHash = undefined;
        chat.onboarding = undefined;
        await chat.save();
        return await reply("Cancelled.");
      }
      if (verb === "JOIN" && !value && chat.inviteHash) {
        if (!actor) {
          chat.onboarding = "invited-name";
          await chat.save();
          return await reply(
            "Send your name to create a Splitzy account and join. If you have an account, tap Link account or send LINK.",
            [commandButton("link", "Link account")],
          );
        }
        const inviteHash = chat.inviteHash;
        const group = await mongoose.connection.transaction(async (session) => {
          const { groupId } = await joinInvitedGroup(
            actor,
            inviteHash,
            session,
          );
          await WhatsAppChatModel.updateOne(
            { _id: chatId },
            {
              $set: { groupId },
              $unset: { inviteHash: 1, onboarding: 1 },
            },
            { session },
          );
          return GroupModel.findById(groupId).session(session);
        });
        return await reply(
          `You’re in ${group?.name}. It’s now your active group.`,
          [groupsButton],
        );
      }
      if (!actor) {
        if (verb === "LINK") {
          chat.onboarding = undefined;
          await chat.save();
          return await reply(
            `Sign in to ${options.webOrigin} and select Connect WhatsApp in Account settings. Then come back here and reply JOIN if you have a pending invitation.`,
          );
        }
        let name: string | undefined;
        if (verb === "NEW" && (button || chat.onboarding !== "invited-name")) {
          if (chat.inviteHash)
            return await reply(
              "Accept your pending invitation before setting up a new account.",
              joinButtons(chat.inviteHash),
            );
          if (value) name = value;
          else {
            chat.onboarding = "name";
            await chat.save();
            return await reply("What name should your group members see?");
          }
        } else if (
          !button &&
          (chat.onboarding === "name" || chat.onboarding === "invited-name")
        ) {
          if (
            (intent?.kind !== "unknown" && intent?.kind !== "ledger") ||
            !isPlainReply(text)
          )
            return await reply(
              "Send the name you want other group members to see, or reply CANCEL.",
            );
          name = text;
        }
        if (!name) return await reply(welcome, welcomeButtons);
        if (name.length < 2 || name.length > 60 || /[\r\n]/.test(name))
          return await reply(
            "Enter a name between 2 and 60 characters on one line.",
          );
        const group = await mongoose.connection.transaction(async (session) => {
          const pending =
            await WhatsAppChatModel.findById(chatId).session(session);
          if (!pending || pending.actorId)
            throw new AppError(
              409,
              "Your WhatsApp account is already connected.",
            );
          const [user] = await UserModel.create(
            [{ name, email: randomUUID() + "@whatsapp.invalid" }],
            { session },
          );
          const newActor = String(user._id);
          if (pending.inviteHash) {
            const { groupId } = await joinInvitedGroup(
              newActor,
              pending.inviteHash,
              session,
            );
            pending.groupId = groupId;
          }
          pending.actorId = newActor;
          pending.inviteHash = undefined;
          pending.onboarding = undefined;
          await pending.save({ session });
          return pending.groupId
            ? GroupModel.findById(pending.groupId).session(session)
            : null;
        });
        return await reply(
          group
            ? `Welcome, ${name}. You’re in ${group.name}. Try “add 500 for dinner”.`
            : `Welcome, ${name}. Tap Create group or send CREATE Goa Trip.`,
          group ? [groupsButton] : [createButton],
        );
      }

      if ((verb === "CREATE" && !value) || intent?.kind === "start_group") {
        await chat.updateOne({ $set: { awaitingGroupName: true } });
        const suggestedName =
          intent?.kind === "start_group" && intent.suggestedName;
        return await reply(
          suggestedName && suggestedName.length <= 80
            ? `Send “${suggestedName}” or another name for the group, or tap Cancel.`
            : groupNamePrompt,
          [cancelCreateButton],
        );
      }
      if (
        verb === "CANCEL_CREATE" ||
        ((verb === "CANCEL" || intent?.kind === "cancel_group") &&
          !button &&
          !message.quotedMessageId &&
          chat.awaitingGroupName)
      ) {
        await chat.updateOne({ $unset: { awaitingGroupName: 1 } });
        return await reply("Group creation cancelled.");
      }

      const groupName =
        intent?.kind === "create_group"
          ? intent.name
          : chat.awaitingGroupName &&
              !["GROUP", "PREVIEW", "REVIEW", "SAVE", "CANCEL"].includes(verb)
            ? groupNameReply(text, intent)
            : undefined;
      if (groupName) {
        const group = await createGroup(
          actor,
          { name: groupName },
          "wa:" + eventId,
        );
        await chat.updateOne({
          $set: { groupId: group.id },
          $unset: { awaitingGroupName: 1 },
        });
        return await reply(
          `Created ${group.name}. Tap Invite a friend or send INVITE to get an invitation link.`,
          [inviteButton(group.id), groupsButton],
        );
      }

      if (intent?.kind === "unrelated")
        return await reply(
          scopeHelp,
          chat.awaitingGroupName
            ? [cancelCreateButton]
            : [groupsButton, createButton],
        );

      const groups = await GroupModel.find({
        members: actor,
        archived: false,
      }).sort({ name: 1, _id: 1 });
      const groupList = groups
        .map((group, n) => `${n + 1}. ${group.name}`)
        .join("\n");
      const groupButtons = groups.slice(0, 8).map((group, n) => ({
        id: "splitzy:group:" + String(group._id),
        text: `${n + 1}. ${group.name}`.slice(0, 20),
      }));
      const group =
        groups.find((g) => String(g._id) === chat.groupId) ??
        (groups.length === 1 ? groups[0] : undefined);
      const activeGroup = intent?.kind === "active_group";
      if (activeGroup && group)
        return await reply(`Active group: ${group.name}.`, [groupsButton]);
      if (verb === "GROUPS" || intent?.kind === "list_groups" || activeGroup)
        return await reply(
          groupList
            ? "Choose a group below or send GROUP followed by its number.\n" +
                groupList
            : "No active groups. Tap Create group or send CREATE followed by a name.",
          groupButtons.length
            ? [...groupButtons, createButton]
            : [createButton],
        );
      const switchTo =
        intent?.kind === "switch_group"
          ? intent.name
          : verb === "GROUP"
            ? value
            : undefined;
      if (switchTo || (verb === "GROUP" && button?.groupId)) {
        const matches = button?.groupId
          ? groups.filter((g) => String(g._id) === button.groupId)
          : /^\d+$/.test(switchTo ?? "")
            ? [groups[Number(switchTo) - 1]].filter(Boolean)
            : groups.filter(
                (g) => g.name.toLowerCase() === switchTo?.toLowerCase(),
              );
        if (matches.length !== 1)
          return await reply(
            "Choose an active group with GROUP <number>.\n" + groupList,
            groupButtons,
          );
        const selected = matches[0];
        const selectedId = String(selected._id);
        await chat.updateOne({
          $set: { groupId: selectedId },
          $unset: { awaitingGroupName: 1 },
        });
        return await reply(
          `Active group: ${selected.name}.`,
          selected.ownerId === actor
            ? [inviteButton(selectedId), previewButton]
            : [previewButton],
        );
      }
      if (intent?.kind === "acknowledge" || intent?.kind === "cancel_group")
        return await reply(
          chat.awaitingGroupName
            ? "Send the name you want for your group, or tap Cancel."
            : group
              ? `Send EXPENSES to see the ledger for ${group.name}. To review an unsaved expense, send PREVIEW.`
              : "Send GROUPS to see your groups, or CREATE to start one.",
          chat.awaitingGroupName
            ? [cancelCreateButton]
            : group
              ? [groupsButton, previewButton]
              : [groupsButton, createButton],
        );
      if (
        intent?.kind === "menu" ||
        ["HELP", "HI", "HII", "HELLO", "MENU"].includes(verb)
      )
        return await reply(
          help,
          group?.ownerId === actor
            ? [groupsButton, createButton, inviteButton(String(group._id))]
            : [groupsButton, createButton, ...(group ? [previewButton] : [])],
        );
      if (!group && chat.awaitingGroupName)
        return await reply(groupNamePrompt, [cancelCreateButton]);
      if (!group)
        return await reply(
          groupList
            ? "Choose a group with GROUP <number>, then send your request.\n" +
                groupList
            : "You have no active group. Tap Create group or open a group invitation.",
          groupButtons.length ? groupButtons : [createButton],
        );
      const groupId = String(group._id);
      if ((verb === "INVITE" && !value) || intent?.kind === "invite") {
        if (button?.groupId && button.groupId !== groupId)
          return await reply(
            "Choose that group again before creating its invitation.",
            [groupsButton],
          );
        const number = options.number();
        if (!number) throw new AppError(503, "The bot number is unavailable.");
        const { token } = await invite(actor, groupId, "wa:" + eventId);
        return await reply(
          `Forward this single-use invitation for ${group.name}:\n${whatsappLink(number, "JOIN " + token)}`,
        );
      }
      const now = new Date();
      let conversation = await ConversationModel.findOne({
        actorId: actor,
        groupId,
        channel: "whatsapp",
        expiresAt: { $gt: now },
      }).sort({ createdAt: -1, _id: -1 });

      async function sendPreview(
        conversationId: string,
        pending: ExpensePreview,
        notice?: string,
        textOnly = false,
      ) {
        const label = `${pending.expense.description} · ${money(pending.expense.amount)}`;
        const reference = textOnly
          ? undefined
          : randomBytes(16).toString("hex");
        const previewText = [
          ...(notice ? [notice, ""] : []),
          `${group.name} · ${label}`,
          `Paid by ${pending.payer} on ${pending.expense.date}.`,
          ...pending.shares.map(
            (share) => `${share.name}: ${money(share.amount)}`,
          ),
          ...(reference ? ["Tap Save expense or Cancel."] : []),
          "You can also swipe right on this preview or choose Reply and send SAVE or CANCEL. If the buttons don’t appear, send PREVIEW TEXT.",
        ].join("\n");
        const outgoingId = await reply(
          previewText,
          reference
            ? [
                { id: "splitzy:save:" + reference, text: "Save expense" },
                { id: "splitzy:cancel:" + reference, text: "Cancel" },
              ]
            : undefined,
        );
        await WhatsAppPreviewModel.create({
          _id: previewKey(outgoingId),
          ...(reference ? { buttonKey: buttonKey(reference) } : {}),
          conversationId,
          proposalId: pending.id,
          groupId,
          label,
          expiresAt: new Date(pending.expiresAt),
        });
      }

      async function showCurrentPreview(notice?: string, textOnly = false) {
        const pending: ExpensePreview | undefined = conversation?.pending;
        if (
          conversation?.status !== "pending" ||
          !pending ||
          (pending.operation && pending.operation !== "create_expense") ||
          Date.parse(pending.expiresAt) <= Date.now()
        ) {
          return await reply(
            "There’s no active expense preview in this group. Send a new expense, for example “add 500”.",
          );
        }
        await sendPreview(String(conversation._id), pending, notice, textOnly);
      }

      if (
        intent?.kind === "preview" ||
        ((verb === "PREVIEW" || verb === "REVIEW") &&
          (!value || value.toUpperCase() === "TEXT"))
      ) {
        return await showCurrentPreview(
          undefined,
          value?.toUpperCase() === "TEXT",
        );
      }
      if (verb === "SAVE" || verb === "CANCEL") {
        const preview = button?.previewRef
          ? await WhatsAppPreviewModel.findOne({
              buttonKey: buttonKey(button.previewRef),
            })
          : message.quotedMessageId &&
            (await WhatsAppPreviewModel.findById(
              previewKey(message.quotedMessageId),
            ));
        if (
          value ||
          !preview ||
          preview.groupId !== groupId ||
          preview.expiresAt <= now
        )
          return await showCurrentPreview(
            "Use the buttons or reply directly to the preview below to save or cancel it.",
          );
        const result = await assistant
          .decide(actor, preview.conversationId, {
            groupId,
            pendingId: preview.proposalId,
            confirm: verb === "SAVE",
          })
          .catch(async (error: unknown) => {
            if (!(error instanceof AppError) || error.status !== 409)
              throw error;
            await showCurrentPreview(error.message);
            return null;
          });
        if (result)
          return await reply(
            result.saved
              ? `Saved ${preview.label} to ${group.name}.`
              : "Expense preview cancelled.",
          );
        return;
      }

      // Only ledger requests and replies tied to an existing ledger task need the model.
      const hasClarification =
        conversation?.status !== "saved" &&
        Boolean(
          conversation?.clarification ||
          (conversation?.expenseDraft && !conversation?.pending),
        );
      const hasLedgerContext =
        hasClarification ||
        (conversation?.status !== "saved" &&
          Boolean(conversation?.pending || conversation?.queryContext?.length));
      if (
        intent?.kind !== "ledger" &&
        !(intent?.kind === "follow_up" && hasLedgerContext) &&
        !(intent?.kind === "unknown" && hasClarification && isPlainReply(text))
      )
        return await reply(scopeHelp, [groupsButton, createButton]);

      if (
        conversation?.status === "pending" &&
        Date.parse(conversation.pending.expiresAt) <= +now
      ) {
        await assistant.decide(actor, String(conversation._id), {
          groupId,
          pendingId: conversation.pending.id,
          confirm: false,
        });
        conversation = null;
      }
      if (!conversation || conversation.status === "saved") {
        conversation = await ConversationModel.create({
          actorId: actor,
          groupId,
          channel: "whatsapp",
          messages: [],
          expiresAt: new Date(+now + 30 * 86400_000),
        });
      }
      const result = await assistant
        .message(actor, String(conversation._id), {
          groupId,
          version: conversation.version,
          message: message.text,
        })
        .catch(async (error: unknown) => {
          if (
            !(error instanceof AppError) ||
            error.code !== "EXPENSE_PREVIEW_PENDING"
          )
            throw error;
          await showCurrentPreview(
            "Finish this expense before starting another one.",
          );
          return null;
        });
      if (!result) return;
      const pending = result.pending;
      if (!pending || conversation.pending?.id === pending.id) {
        const answer = result.messages.at(-1);
        const content = answer?.content ?? "Please try again.";
        return await reply(
          answer?.evidence?.length ? content : `${group.name}\n${content}`,
        );
      }
      if (pending.operation && pending.operation !== "create_expense") {
        await assistant.decide(actor, result.id, {
          groupId,
          pendingId: pending.id,
          confirm: false,
        });
        return await reply(
          "Use the Splitzy website for that action. WhatsApp can create new expenses.",
        );
      }
      await sendPreview(result.id, pending);
    } catch (error) {
      if (error instanceof AppError) {
        if (error.code === "AI_UNAVAILABLE") {
          return await reply(
            `${error.message} You can still send GROUPS, EXPENSES, or PREVIEW.`,
            [groupsButton, previewButton],
          );
        }
        if (error.status === 410) {
          await WhatsAppChatModel.updateOne(
            { _id: chatId },
            { $unset: { inviteHash: 1, onboarding: 1 } },
          );
        }
        return await reply(error.message);
      }
      if (
        error instanceof mongoose.Error.ValidationError ||
        (error as { name?: string }).name === "ZodError"
      )
        return await reply(
          "Check the group name or expense details and try again.",
        );
      console.error("WhatsApp could not complete a message.");
      return await reply(
        "Splitzy could not complete that request. For a save, reply to the same preview again to check the result.",
      );
    }
  }

  return handle;
}
