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
    throw new DatabaseSetupError(
      "PORT or API_PORT must be a valid port number.",
    );
  let origin: string;
  try {
    origin = normalizeAppOrigin(env.APP_ORIGIN ?? "http://localhost:3100");
  } catch (error) {
    throw new DatabaseSetupError((error as Error).message);
  }
  let hostedWhatsApp:
    { encryptionKey: Buffer; pairingToken: string } | undefined;
  if (env.NODE_ENV === "production" && env.SPLITZY_WHATSAPP === "true") {
    const sessionKey = env.WHATSAPP_SESSION_KEY ?? "";
    const pairingToken = env.WHATSAPP_PAIRING_TOKEN ?? "";
    if (
      !/^[0-9a-f]{64}$/i.test(sessionKey) ||
      !/^[0-9a-f]{64}$/i.test(pairingToken) ||
      sessionKey.toLowerCase() === pairingToken.toLowerCase()
    )
      throw new DatabaseSetupError(
        "Set WHATSAPP_SESSION_KEY and WHATSAPP_PAIRING_TOKEN to two distinct 64-digit hex secrets.",
      );
    if (!origin.startsWith("https://"))
      throw new DatabaseSetupError(
        "Set APP_ORIGIN to the HTTPS frontend URL for hosted WhatsApp.",
      );
    hostedWhatsApp = {
      encryptionKey: Buffer.from(sessionKey, "hex"),
      pairingToken,
    };
  }
  return {
    uri,
    secret,
    port,
    host: env.NODE_ENV === "production" ? "0.0.0.0" : "127.0.0.1",
    origin,
    demoMode: mode === "true",
    google: googleConfig(env, origin),
    hostedWhatsApp,
  };
}
