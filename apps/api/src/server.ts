import { initializeTracing, flushTracing } from "./tracing";
import "dotenv/config";
import { startLocalWhatsApp } from "./whatsapp-local";
import { startHostedWhatsApp } from "./whatsapp-hosted";
import {
  connect,
  disconnect,
  databaseErrorMessage,
} from "@splitzy/application";
import { createApp } from "./app";
import { serverConfig } from "./config";
async function start() {
  const config = serverConfig();
  initializeTracing();
  await connect(config.uri, { requireFreshDatabase: !config.demoMode });
  const hosted =
    config.hostedWhatsApp &&
    startHostedWhatsApp(
      config.origin,
      config.secret,
      config.hostedWhatsApp.encryptionKey,
      config.hostedWhatsApp.pairingToken,
    );
  const whatsapp =
    hosted ??
    (process.env.SPLITZY_WHATSAPP === "true" &&
    process.env.NODE_ENV !== "production"
      ? await startLocalWhatsApp(config.origin, config.secret)
      : undefined);
  const server = createApp(config.secret, config.origin, {
    demoMode: config.demoMode,
    google: config.google,
    whatsappNumber: whatsapp?.number,
    whatsappPairing: hosted?.pairing,
  }).listen(config.port, config.host, () =>
    console.log(
      `Splitzy API ready on http://${config.host}:${config.port} (${config.demoMode ? "local demo" : "configured database"})`,
    ),
  );
  let stopping = false;
  async function stop() {
    if (stopping) return;
    stopping = true;
    const force = setTimeout(() => {
      server.closeAllConnections();
      void disconnect().finally(() => process.exit(1));
    }, 10000);
    force.unref();
    const stopWhatsApp = whatsapp?.stop();
    server.close(() => {
      void Promise.allSettled([flushTracing(), stopWhatsApp])
        .then(() => disconnect())
        .then(() => {
          clearTimeout(force);
          process.exit(0);
        });
    });
  }
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  server.on("error", () => {
    console.error(
      "The API could not start. Check that the configured port is available.",
    );
    void Promise.resolve(whatsapp?.stop())
      .finally(disconnect)
      .finally(() => process.exit(1));
  });
}
start().catch((error) => {
  console.error(databaseErrorMessage(error));
  process.exitCode = 1;
});
