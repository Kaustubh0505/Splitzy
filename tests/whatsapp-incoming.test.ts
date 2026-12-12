import { describe, expect, it } from "vitest";
import { incomingText } from "../apps/whatsapp/src/incoming";

describe("WhatsApp incoming text", () => {
  it("accepts direct text and retains the quoted message id", () => {
    expect(
      incomingText({
        key: { remoteJid: "123@s.whatsapp.net", id: "message-1" },
        message: {
          extendedTextMessage: {
            text: " SAVE ",
            contextInfo: { stanzaId: "preview-1" },
          },
        },
      }),
    ).toEqual({
      chatId: "123@s.whatsapp.net",
      messageId: "message-1",
      text: "SAVE",
      quotedMessageId: "preview-1",
    });
  });

  it("extracts native reply IDs without treating the button label as a command", () => {
    expect(
      incomingText({
        key: { remoteJid: "123@lid", id: "button-tap" },
        message: {
          templateButtonReplyMessage: {
            selectedId: "splitzy:save:" + "a".repeat(32),
            selectedDisplayText: "Save expense",
          },
        },
      }),
    ).toEqual({
      chatId: "123@lid",
      messageId: "button-tap",
      text: "",
      buttonId: "splitzy:save:" + "a".repeat(32),
    });
    expect(
      incomingText({
        key: { remoteJid: "123@lid", id: "other-tap" },
        message: {
          templateButtonReplyMessage: {
            selectedId: "other",
            selectedDisplayText: "SAVE",
          },
        },
      }),
    ).toBeNull();
  });

  it("ignores outgoing, group, missing-id and non-text messages", () => {
    for (const key of [
      { remoteJid: "123@s.whatsapp.net", id: "1", fromMe: true },
      { remoteJid: "123@g.us", id: "1" },
      { remoteJid: "123@s.whatsapp.net" },
    ]) {
      expect(
        incomingText({ key, message: { conversation: "hello" } }),
      ).toBeNull();
    }
    expect(
      incomingText({
        key: { remoteJid: "123@lid", id: "1" },
        message: { imageMessage: {} },
      }),
    ).toBeNull();
  });
});
