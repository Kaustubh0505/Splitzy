import makeWASocket, {
  DisconnectReason,
  jidNormalizedUser,
  Browsers,
  useMultiFileAuthState,
  type proto,
} from "@whiskeysockets/baileys";
import type { ReplyButton } from "./buttons";
import { chmod, mkdir } from "node:fs/promises";
import { incomingText, type IncomingText } from "./incoming";

type ConnectionUpdate = {
  connection?: string;
  lastDisconnect?: { error?: unknown };
  qr?: string;
  isNewLogin?: boolean;
};

export async function listenForWhatsApp(
  options: (
    | { sessionDirectory: string }
    | {
        auth: Pick<
          Awaited<ReturnType<typeof useMultiFileAuthState>>,
          "state" | "saveCreds"
        >;
      }
  ) & {
    onQr: (qr: string) => void;
    onMessage: (message: IncomingText) => Promise<void>;
    onLoggedOut: () => void;
    onConnection: (number?: string) => void;
  },
) {
  const { state, saveCreds } =
    "auth" in options
      ? options.auth
      : await openLocalAuth(options.sessionDirectory);
  let stopped = false;
  let socket: ReturnType<typeof makeWASocket> | undefined;
  let reconnect: ReturnType<typeof setTimeout> | undefined;
  let messages = Promise.resolve();
  let credentials = Promise.resolve();

  function connect() {
    if (stopped) return;
    const quiet = () => {};
    const logger = {
      level: "silent",
      child: () => logger,
      trace: quiet,
      debug: quiet,
      info: quiet,
      warn: quiet,
      error: quiet,
    };
    const current = makeWASocket({
      auth: state,
      logger,
      browser: Browsers.ubuntu("Chrome"),
      syncFullHistory: false,
    });
    socket = current;
    current.ev.on("creds.update", () => {
      credentials = credentials.then(saveCreds).catch(() => {
        console.error("Could not save WhatsApp session credentials.");
      });
    });
    current.ev.on("connection.update", (update: ConnectionUpdate) => {
      if (stopped || current !== socket) return;
      if (update.qr) options.onQr(update.qr);
      if (update.isNewLogin)
        console.log("WhatsApp accepted the pairing request.");
      if (update.connection === "open") {
        const jid = jidNormalizedUser(current.user?.id);
        options.onConnection(
          jid.endsWith("@s.whatsapp.net") ? jid.split("@")[0] : undefined,
        );
      }
      if (update.connection === "close") options.onConnection();
      if (update.connection !== "close" || stopped) return;
      const error = update.lastDisconnect?.error as
        { output?: { statusCode?: number } } | undefined;
      const status = error?.output?.statusCode;
      console.log(
        "WhatsApp connection closed (status " + (status ?? "unknown") + ").",
      );
      if (status === DisconnectReason.loggedOut) {
        options.onLoggedOut();
        return;
      }
      reconnect = setTimeout(connect, 2000);
    });
    current.ev.on("messages.upsert", ({ messages: batch, type }) => {
      if (stopped || type !== "notify") return;
      for (const item of batch as proto.IWebMessageInfo[]) {
        const incoming = incomingText(item);
        if (!incoming) continue;
        messages = messages
          .then(async () => {
            const jid = jidNormalizedUser(incoming.chatId);
            const other = jidNormalizedUser(
              (item.key as { remoteJidAlt?: string })?.remoteJidAlt,
            );
            const mappings = current.signalRepository.lidMapping;
            const alternate =
              other.endsWith("@lid") || other.endsWith("@s.whatsapp.net")
                ? other
                : jid.endsWith("@lid")
                  ? await mappings.getPNForLID(jid)
                  : await mappings.getLIDForPN(jid);
            const senderIds = [
              jid,
              ...(alternate ? [jidNormalizedUser(alternate)] : []),
            ].sort();
            await options.onMessage({ ...incoming, senderIds });
          })
          .catch(() => {
            console.error("Could not process an incoming WhatsApp message.");
          });
      }
    });
  }

  connect();
  return {
    async sendText(
      chatId: string,
      text: string,
      buttons?: ReplyButton[],
    ): Promise<string> {
      if (!socket) throw new Error("WhatsApp is disconnected.");
      const current = socket;
      const result = buttons?.length
        ? await current
            .sendMessage(chatId, {
              interactive: {
                body: text,
                nativeFlow: {
                  buttons: buttons.map((button) => ({
                    ...button,
                    type: "quick_reply",
                  })),
                },
              },
            })
            .catch(() => {
              console.warn(
                "WhatsApp interactive message failed. Sending text.",
              );
              return current.sendMessage(chatId, { text });
            })
        : await current.sendMessage(chatId, { text });
      if (!result?.key.id)
        throw new Error("WhatsApp did not return a message ID.");
      return result.key.id;
    },
    async stop() {
      stopped = true;
      if (reconnect) clearTimeout(reconnect);
      await messages;
      socket?.end(undefined);
      socket = undefined;
      await credentials;
    },
  };
}

async function openLocalAuth(directory: string) {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  await chmod(directory, 0o700);
  return useMultiFileAuthState(directory);
}
