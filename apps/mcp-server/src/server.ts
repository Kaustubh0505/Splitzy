import { config } from "dotenv";
import { fileURLToPath } from "node:url";
config({
  path: fileURLToPath(new URL("../../../.env", import.meta.url)),
  quiet: true,
});
import {
  connect,
  disconnect,
  requireDatabaseUri,
  databaseErrorMessage,
} from "@splitzy/application";
import { mcpHttp } from "./http";
try {
  const port = Number(process.env.MCP_PORT ?? 4200);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error();
  await connect(requireDatabaseUri(), { requireFreshDatabase: true });
  const server = mcpHttp().listen(port, "127.0.0.1", () =>
    console.error(`Splitzy MCP listening on 127.0.0.1:${port}/mcp`),
  );
  for (const signal of ["SIGINT", "SIGTERM"] as const)
    process.on(signal, () =>
      server.close(() => {
        void disconnect().then(() => process.exit(0));
      }),
    );
} catch (error) {
  console.error(databaseErrorMessage(error));
  process.exitCode = 1;
}
