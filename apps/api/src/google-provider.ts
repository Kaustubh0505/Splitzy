import { OAuth2Client, CodeChallengeMethod } from "google-auth-library";
import { createHash, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import type { GoogleConfig } from "./google-config";
export class GoogleAuthError extends Error {
  constructor(public code: string) {
    super(code);
    this.name = "GoogleAuthError";
  }
}
export interface GoogleIdentity {
  sub: string;
  email: string;
  name: string;
}
export interface GoogleProvider {
  authorizationUrl(input: {
    state: string;
    nonce: string;
    challenge: string;
    redirectUri: string;
  }): string;
  exchange(input: {
    code: string;
    verifier: string;
    nonceHash: string;
    redirectUri: string;
  }): Promise<GoogleIdentity>;
}
export function googleTokenClient(config: GoogleConfig) {
  return new OAuth2Client({
    clientId: config.clientId,
    clientSecret: config.clientSecret,
    redirectUri: config.redirectUri,
    transporterOptions: { timeout: 10000, retry: false },
  });
}
export async function verifyGoogleIdentity(
  client: OAuth2Client,
  idToken: string,
  clientId: string,
  nonceHash: string,
): Promise<GoogleIdentity> {
  try {
    const ticket = await client.verifyIdToken({ idToken, audience: clientId });
    const payload = ticket.getPayload() as ReturnType<
      typeof ticket.getPayload
    > & { nonce?: string };
    if (
      !payload ||
      typeof payload.nonce !== "string" ||
      typeof payload.sub !== "string" ||
      !payload.sub ||
      payload.sub.length > 255 ||
      payload.email_verified !== true ||
      typeof payload.email !== "string" ||
      !payload.email
    )
      throw new Error();
    const received = createHash("sha256").update(payload.nonce).digest("hex");
    if (
      !/^[a-f0-9]{64}$/.test(nonceHash) ||
      !timingSafeEqual(Buffer.from(received), Buffer.from(nonceHash))
    )
      throw new Error();
    const email = z.email().max(254).parse(payload.email.trim().toLowerCase());
    return {
      sub: payload.sub,
      email,
      name: (payload.name?.trim() || email.split("@")[0]).slice(0, 60),
    };
  } catch {
    throw new GoogleAuthError("google_invalid");
  }
}
export function createGoogleProvider(config: GoogleConfig): GoogleProvider {
  const verifier = googleTokenClient(config);
  return {
    authorizationUrl(input) {
      const url = new URL(
        verifier.generateAuthUrl({
          response_type: "code",
          scope: ["openid", "email", "profile"],
          access_type: "online",
          prompt: "select_account",
          state: input.state,
          redirect_uri: input.redirectUri,
          code_challenge: input.challenge,
          code_challenge_method: CodeChallengeMethod.S256,
        }),
      );
      url.searchParams.set("nonce", input.nonce);
      return url.href;
    },
    async exchange(input) {
      const client = googleTokenClient(config);
      let idToken: string | undefined | null;
      try {
        const { tokens } = await client.getToken({
          code: input.code,
          codeVerifier: input.verifier,
          redirect_uri: input.redirectUri,
        });
        idToken = tokens.id_token;
      } catch {
        throw new GoogleAuthError("google_unavailable");
      }
      if (!idToken) throw new GoogleAuthError("google_invalid");
      return verifyGoogleIdentity(
        verifier,
        idToken,
        config.clientId,
        input.nonceHash,
      );
    },
  };
}
