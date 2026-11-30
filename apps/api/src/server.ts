import { initializeTracing, flushTracing } from "./tracing";
import "dotenv/config";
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
  const server = createApp(config.secret, config.origin, {
    demoMode: config.demoMode,
    google: config.google,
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
    server.close(() => {
      void flushTracing()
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
    console.error("The API could not start. Check that the configured port is available.");
    void disconnect().finally(() => process.exit(1));
  });
}
start().catch((error) => {
  console.error(databaseErrorMessage(error));
  process.exitCode = 1;
});
