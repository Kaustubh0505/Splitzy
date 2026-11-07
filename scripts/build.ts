import "dotenv/config";
import { spawn } from "node:child_process";
const child = spawn("pnpm", ["--filter", "@splitzy/web", "build"], {
  stdio: "inherit",
  env: { ...process.env, NODE_ENV: "production" },
});
child.on("exit", (code) => process.exit(code ?? 1));
