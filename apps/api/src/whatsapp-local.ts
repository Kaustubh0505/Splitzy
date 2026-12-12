import { mkdir, rename, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { listenForWhatsApp } from "../../whatsapp/src/listener";
import { createWhatsAppBot } from "../../whatsapp/src/bot";
import { qrSvg } from "../../whatsapp/src/qr";

export async function startLocalWhatsApp(
  webOrigin: string,
  deviceLoginSecret: string,
) {
  const directory = resolve(".data");
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const pairingPage = resolve(directory, "whatsapp-pairing.html");
  let botNumber: string | undefined;
  let render = Promise.resolve();
  function showPairing(markup: string, refresh = false) {
    render = render
      .then(async () => {
        const temporaryPage = pairingPage + ".tmp";
        await writeFile(
          temporaryPage,
          '<!doctype html><meta charset="utf-8">' +
            (refresh ? '<meta http-equiv="refresh" content="4">' : "") +
            '<title>Pair Splitzy WhatsApp</title><main style="font:16px system-ui;max-width:400px;margin:48px auto"><h1>Pair Splitzy WhatsApp</h1>' +
            markup +
            "</main>",
          { mode: 0o600 },
        );
        await rename(temporaryPage, pairingPage);
      })
      .catch(() =>
        console.error("Could not update the local WhatsApp pairing page."),
      );
  }
  showPairing("<p>Waiting for WhatsApp to generate a QR.</p>", true);
  const bot = createWhatsAppBot({
    number: () => botNumber,
    send: (chatId, text, buttons) => listener.sendText(chatId, text, buttons),
    webOrigin,
    deviceLoginSecret,
  });
  const listener = await listenForWhatsApp({
    sessionDirectory: resolve(directory, "whatsapp-session"),
    onMessage: async (message) => {
      if (botNumber) await bot(message);
    },
    onQr(qr) {
      showPairing(
        "<p>On the dedicated WhatsApp phone, open Linked devices → Link a device and scan this code.</p>" +
          qrSvg(qr),
        true,
      );
      console.log("WhatsApp QR ready at " + pairingPage);
    },
    onConnection(number) {
      botNumber = number;
      if (number) {
        showPairing(
          "<p>Connected. Send hi from a second WhatsApp account.</p>",
        );
        console.log("Splitzy WhatsApp connected.");
      } else {
        showPairing(
          "<p>Reconnecting to WhatsApp. The next QR will appear here.</p>",
          true,
        );
      }
    },
    onLoggedOut() {
      showPairing(
        "<p>WhatsApp logged out. Move the local whatsapp-session folder aside and restart to pair again.</p>",
      );
      console.log("WhatsApp logged out.");
    },
  });
  return {
    number: () => botNumber,
    async stop() {
      await listener.stop();
      showPairing("<p>The Splitzy WhatsApp listener is stopped.</p>");
    },
  };
}
