import "dotenv/config";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import { randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { connect } from "../packages/application/src/index";
import { seed } from "./seed";
import mongoose from "mongoose";
if (process.env.NODE_ENV === "production")
  throw new Error("The local synthetic demo cannot run in production.");
await mkdir(".data/mongo", { recursive: true });
const repl = await MongoMemoryReplSet.create({
  binary: { version: "8.0.17" },
  replSet: { count: 1, storageEngine: "wiredTiger" },
  instanceOpts: [{ port: 27018, dbPath: process.cwd() + "/.data/mongo" }],
});
const uri = repl.getUri("splitzy");
await connect(uri);
await seed();
await mongoose.disconnect();
const child = spawn("pnpm", ["dev"], {
  stdio: "inherit",
  env: {
    ...process.env,
    DEMO_MODE: "true",
    MONGODB_URI: uri,
    JWT_SECRET: process.env.JWT_SECRET || randomBytes(48).toString("hex"),
  },
});
let stopping = false;
async function stop() {
  if (stopping) return;
  stopping = true;
  child.kill("SIGTERM");
  await repl.stop({ doCleanup: false });
  process.exit(0);
}
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
child.on("exit", stop);
