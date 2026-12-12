import { createHash, timingSafeEqual } from "node:crypto";
import type { RequestHandler } from "express";
import mongoose from "mongoose";
import { createWhatsAppBot } from "../../whatsapp/src/bot";
import { listenForWhatsApp } from "../../whatsapp/src/listener";
import {
  whatsappListenerLeaseMs,
  whatsappMongoAuth,
} from "../../whatsapp/src/mongo-auth";
import { qrSvg } from "../../whatsapp/src/qr";

export function startHostedWhatsApp(
  webOrigin: string,
  secret: string,
  encryptionKey: Buffer,
  pairingToken: string,
) {
  const store = whatsappMongoAuth(mongoose.connection.db!, encryptionKey);
  const digest = (value: string) => createHash("sha256").update(value).digest();
  const credentials = digest(`splitzy:${pairingToken}`);
  let listener: Awaited<ReturnType<typeof listenForWhatsApp>> | undefined;
  let number: string | undefined;
  let qr: { value: string; expiresAt: number } | undefined;
  let task: Promise<void> | undefined;
  let loggedOut = false;
  let stopping = false;
  let leaseUntil = 0;
  const connectedNumber = () => (Date.now() < leaseUntil ? number : undefined);

  async function disconnectListener() {
    number = undefined;
    qr = undefined;
    const previous = listener;
    listener = undefined;
    await previous?.stop();
  }

  const bot = createWhatsAppBot({
    number: connectedNumber,
    webOrigin,
    deviceLoginSecret: secret,
    async send(chatId, text, buttons) {
      if (!listener || !connectedNumber())
        throw Error("WhatsApp is disconnected.");
      return listener.sendText(chatId, text, buttons);
    },
  });

  async function maintain() {
    const started = Date.now();
    if (!(await store.acquire())) {
      await disconnectListener();
      return;
    }
    leaseUntil = started + whatsappListenerLeaseMs;
    if (loggedOut) {
      await disconnectListener();
      await store.clear();
      loggedOut = false;
    }
    if (listener || stopping) return;
    const auth = await store.load();
    if (stopping) return;
    listener = await listenForWhatsApp({
      auth,
      onQr(value) {
        qr = { value, expiresAt: Date.now() + 30_000 };
        console.log("WhatsApp pairing page is ready.");
      },
      async onMessage(message) {
        if (connectedNumber()) await bot(message);
      },
      onConnection(connected) {
        number = connected;
        qr = undefined;
        if (connected) console.log("Splitzy WhatsApp connected.");
      },
      onLoggedOut() {
        loggedOut = true;
      },
    });
  }

  function tick() {
    if (task || stopping) return;
    task = maintain()
      .catch(async () => {
        console.warn(
          "WhatsApp listener could not start or renew its session. Retrying.",
        );
        await disconnectListener();
      })
      .finally(() => {
        task = undefined;
      });
  }

  const interval = setInterval(tick, 5000);
  interval.unref();
  tick();

  const pairing: RequestHandler = (req, res) => {
    const supplied = /^Basic ([A-Za-z0-9+/=]+)$/.exec(
      req.get("authorization") ?? "",
    )?.[1];
    if (
      !supplied ||
      !timingSafeEqual(
        credentials,
        digest(Buffer.from(supplied, "base64").toString()),
      )
    ) {
      res.setHeader(
        "WWW-Authenticate",
        'Basic realm="Splitzy WhatsApp pairing", charset="UTF-8"',
      );
      res
        .status(401)
        .type("text/plain")
        .send("Pairing requires operator credentials.");
      return;
    }
    const connected = connectedNumber();
    const body = connected
      ? "<p>Connected. Send hi from a second WhatsApp account.</p>"
      : qr && Math.min(qr.expiresAt, leaseUntil) > Date.now()
        ? `<p>On the bot phone, open Linked devices → Link a device and scan this code.</p>${qrSvg(qr.value)}`
        : "<p>Waiting for the WhatsApp listener to generate a QR.</p>";
    res
      .type("html")
      .send(
        `<!doctype html><html lang="en"><meta charset="utf-8">${connected ? "" : '<meta http-equiv="refresh" content="4">'}<title>Splitzy WhatsApp pairing</title><main><h1>Splitzy WhatsApp pairing</h1>${body}</main></html>`,
      );
  };

  return {
    number: connectedNumber,
    pairing,
    async stop() {
      stopping = true;
      clearInterval(interval);
      await task;
      await disconnectListener();
      await store.release();
    },
  };
}
