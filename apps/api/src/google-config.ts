import { DatabaseSetupError } from "@splitzy/application";
import { allowedAppOrigins } from "./origin";
export const googleCallbackPath = "/api/v1/auth/google/callback";
export interface GoogleConfig {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  callbacks: Map<string, string>;
}
export function googleConfig(
  env: NodeJS.ProcessEnv,
  origin: string,
): GoogleConfig | undefined {
  const clientId = env.GOOGLE_CLIENT_ID?.trim() ?? "",
    clientSecret = env.GOOGLE_CLIENT_SECRET?.trim() ?? "";
  if (!clientId && !clientSecret) return undefined;
  if (
    !clientId ||
    !clientSecret ||
    !clientId.endsWith(".apps.googleusercontent.com") ||
    /[<>]/.test(clientId + clientSecret) ||
    /^your-/i.test(clientId + clientSecret)
  )
    throw new DatabaseSetupError(
      "Set both GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET to valid Google Web application credentials, or leave both blank to disable Google sign-in.",
    );
  const value = env.GOOGLE_REDIRECT_URI?.trim();
  let redirect: URL;
  try {
    redirect = new URL(value ?? "");
    if (
      redirect.origin !== origin ||
      redirect.pathname !== googleCallbackPath ||
      redirect.search ||
      redirect.hash ||
      redirect.username ||
      redirect.password
    )
      throw new Error();
    if (env.NODE_ENV === "production" && redirect.protocol !== "https:")
      throw new Error();
  } catch {
    throw new DatabaseSetupError(
      "GOOGLE_REDIRECT_URI must match APP_ORIGIN followed by /api/v1/auth/google/callback, with HTTPS in production.",
    );
  }
  const callbacks = new Map<string, string>();
  for (const allowed of allowedAppOrigins(
    origin,
    env.NODE_ENV !== "production",
  )) {
    if (new URL(allowed).hostname === "[::1]") continue;
    callbacks.set(allowed, allowed + googleCallbackPath);
  }
  return { clientId, clientSecret, redirectUri: redirect.href, callbacks };
}
