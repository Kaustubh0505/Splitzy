import "dotenv/config";
import { serverConfig } from "../apps/api/src/config";
import { databaseErrorMessage } from "../packages/application/src/index";
import { spawn } from "node:child_process";
try {
  serverConfig();
} catch (error) {
  console.error(databaseErrorMessage(error));
  process.exit(1);
}
const child = spawn(
  "pnpm",
  [
    "exec",
    "concurrently",
    "-k",
    "-n",
    "api,web",
    "pnpm --filter @splitzy/api dev",
    "pnpm --filter @splitzy/web dev",
  ],
  { stdio: "inherit", env: process.env },
);
for (const signal of ["SIGINT", "SIGTERM"] as const)
  process.on(signal, () => child.kill(signal));
child.on("exit", (code) => process.exit(code ?? 0));
