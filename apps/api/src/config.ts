import { googleConfig } from "./google-config";
import { normalizeAppOrigin } from "./origin";
import { isLocalDatabaseUri } from "@splitzy/application";
import { DatabaseSetupError, requireDatabaseUri } from "@splitzy/application";
export function serverConfig(env: NodeJS.ProcessEnv = process.env) {
  const uri = requireDatabaseUri(env);
  const secret = env.JWT_SECRET;
  if (
    !secret ||
    secret.length < 32 ||
    /replace-with|change-before-deploy/i.test(secret)
  )
    throw new DatabaseSetupError(
      "Set JWT_SECRET to a random value of at least 32 characters in the root .env file.",
    );
  const mode = env.DEMO_MODE ?? "false";
  if (!["true", "false"].includes(mode))
    throw new DatabaseSetupError("DEMO_MODE must be true or false.");
  if (mode === "true" && env.NODE_ENV === "production")
    throw new DatabaseSetupError("Demo mode cannot run in production.");
  if (mode === "true" && !isLocalDatabaseUri(uri))
    throw new DatabaseSetupError(
      "DEMO_MODE=true is restricted to a local MongoDB database. Use DEMO_MODE=false for Atlas.",
    );
  const port = Number(env.PORT ?? env.API_PORT ?? 4100);
  if (!Number.isInteger(port) || port < 1 || port > 65535)
    throw new DatabaseSetupError("PORT or API_PORT must be a valid port number.");
  let origin: string;
  try {
    origin = normalizeAppOrigin(env.APP_ORIGIN ?? "http://localhost:3100");
  } catch (error) {
    throw new DatabaseSetupError((error as Error).message);
  }
  return {
    uri,
    secret,
    port,
    host: env.NODE_ENV === "production" ? "0.0.0.0" : "127.0.0.1",
    origin,
    demoMode: mode === "true",
    google: googleConfig(env, origin),
  };
}
