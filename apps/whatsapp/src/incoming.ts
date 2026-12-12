import {
  getInteractiveResponse,
  normalizeMessageContent,
  type proto,
} from "@whiskeysockets/baileys";

export type IncomingText = {
  chatId: string;
  senderIds?: string[];
  messageId: string;
  text: string;
  buttonId?: string;
  quotedMessageId?: string;
};

/** Accept direct text and Splitzy button replies with a message ID. */
export function incomingText(
  message: proto.IWebMessageInfo,
): IncomingText | null {
  const { key } = message;
  const chatId = key?.remoteJid;
  const messageId = key?.id;
  if (
    key?.fromMe ||
    !chatId ||
    !messageId ||
    (!chatId.endsWith("@s.whatsapp.net") && !chatId.endsWith("@lid"))
  ) {
    return null;
  }

  const interactive = getInteractiveResponse(message);
  if (interactive?.id?.startsWith("splitzy:"))
    return { chatId, messageId, text: "", buttonId: interactive.id };
  const content = normalizeMessageContent(message.message ?? undefined);
  const text = content?.conversation ?? content?.extendedTextMessage?.text;
  if (!text?.trim()) return null;
  const quotedMessageId =
    content?.extendedTextMessage?.contextInfo?.stanzaId ?? undefined;
  return { chatId, messageId, text: text.trim(), quotedMessageId };
}
