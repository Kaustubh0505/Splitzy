import { config } from "dotenv";
import { fileURLToPath } from "node:url";
config({
  path: fileURLToPath(new URL("../../../.env", import.meta.url)),
  quiet: true,
});
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  connect,
  AppError,
  DatabaseSetupError,
  disconnect,
  requireDatabaseUri,
  databaseErrorMessage,
} from "@splitzy/application";
import { buildMcp, tokenGrant } from "./index";
try {
  const token = process.env.SPLITZY_MCP_TOKEN;
  if (!token)
    throw new DatabaseSetupError(
      "Set SPLITZY_MCP_TOKEN to an active token created in Account settings.",
    );
  await connect(requireDatabaseUri(), { requireFreshDatabase: true });
  await tokenGrant(token);
  await buildMcp(() => tokenGrant(token)).connect(new StdioServerTransport());
  process.on("SIGTERM", () => {
    void disconnect().then(() => process.exit(0));
  });
} catch (error) {
  console.error(
    error instanceof AppError ? error.message : databaseErrorMessage(error),
  );
  process.exitCode = 1;
}
