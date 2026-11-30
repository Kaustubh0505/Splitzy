import type { Express, RequestHandler, Response, CookieOptions } from "express";
import { rateLimit } from "express-rate-limit";
import bcrypt from "bcryptjs";
import mongoose from "mongoose";
import { randomBytes, createHash } from "node:crypto";
import { z } from "zod";
import {
  AppError,
  OAuthAttemptModel,
  GoogleConfirmationModel,
  UserModel,
  SessionModel,
  hash,
} from "@splitzy/application";
import type { GoogleConfig } from "./google-config";
import {
  GoogleAuthError,
  type GoogleProvider,
  type GoogleIdentity,
} from "./google-provider";

export function safeGoogleReturnPath(value: unknown): string {
  if (value === undefined) return "/";
  if (
    typeof value !== "string" ||
    value.length > 512 ||
    !value.startsWith("/") ||
    value.startsWith("//") ||
    value.includes("\\") ||
    Array.from(value).some((char) => char.charCodeAt(0) < 32)
  )
    throw new AppError(400, "Choose a valid Splitzy return destination.");
  const u = new URL(value, "https://splitzy.invalid");
  if (u.origin !== "https://splitzy.invalid" || u.hash)
    throw new AppError(400, "Choose a valid Splitzy return destination.");
  const keys = [...u.searchParams.keys()];
  if (
    u.pathname === "/" &&
    keys.every((k) => k === "view") &&
    keys.length <= 1 &&
    (!keys.length ||
      ["overview", "groups", "activity"].includes(
        u.searchParams.get("view") ?? "",
      ))
  )
    return u.pathname + u.search;
  if (/^\/groups\/[a-f0-9]{24}$/.test(u.pathname) && !u.search)
    return u.pathname;
  if (
    u.pathname === "/join" &&
    keys.length === 1 &&
    keys[0] === "token" &&
    /^[a-f0-9]{64}$/.test(u.searchParams.get("token") ?? "")
  )
    return u.pathname + u.search;
  throw new AppError(400, "Choose a valid Splitzy return destination.");
}
const cookieName = (stateHash: string) =>
  "splitzy_google_" + stateHash.slice(0, 24);
const confirmationCookie = "splitzy_google_confirm";
const confirmationRequired = "google_confirm_existing";
const random = () => randomBytes(32).toString("base64url");
type Dependencies = {
  origin: string;
  config?: GoogleConfig;
  provider?: GoogleProvider;
  cookie: CookieOptions;
  auth: RequestHandler;
  issue: (res: Response, userId: string) => Promise<void>;
};
export function mountGoogleAuth(app: Express, deps: Dependencies) {
  const limit = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 30,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: {
      error: {
        code: "RATE_LIMITED",
        message: "Too many Google sign-in attempts. Try again in 15 minutes.",
      },
    },
  });
  const cookie = {
    ...deps.cookie,
    path: "/api/v1/auth/google",
    maxAge: 10 * 60 * 1000,
  };
  function configured() {
    if (!deps.config || !deps.provider)
      throw new AppError(
        503,
        "Google sign-in is not configured yet. Use email and password.",
        "GOOGLE_DISABLED",
      );
    return { config: deps.config, provider: deps.provider };
  }
  app.get("/api/v1/auth/providers", deps.auth, async (_req, res) => {
    const user = await UserModel.findById(res.locals.actor).select(
      "+passwordHash +googleSub",
    );
    if (!user) throw new AppError(401, "Please sign in again.");
    res.json({ password: !!user.passwordHash, google: !!user.googleSub });
  });
  async function begin(req: any, res: Response, intent: "signin" | "link") {
    const { config, provider } = configured();
    const origin = req.get("Origin");
    const redirectUri =
      typeof origin === "string" ? config.callbacks.get(origin) : undefined;
    if (!redirectUri)
      throw new AppError(
        400,
        "Use localhost:3100 or 127.0.0.1:3100 to start Google sign-in.",
        "GOOGLE_ORIGIN",
      );
    const body = z
      .object({
        returnTo: z.unknown().optional(),
        entryPath: z.enum(["/login", "/register"]).optional(),
        password: z.string().max(72).optional(),
      })
      .parse(req.body ?? {});
    const returnTo = safeGoogleReturnPath(body.returnTo);
    let actorId: string | undefined, family: string | undefined;
    if (intent === "link") {
      const user = await UserModel.findById(res.locals.actor).select(
        "+passwordHash +googleSub",
      );
      if (
        !user?.passwordHash ||
        !body.password ||
        !(await bcrypt.compare(body.password, user.passwordHash))
      )
        throw new AppError(
          401,
          "Confirm your existing Splitzy password to connect Google.",
          "UNAUTHENTICATED",
        );
      if (user.googleSub)
        throw new AppError(
          409,
          "A Google account is already connected.",
          "GOOGLE_LINK_CONFLICT",
        );
      actorId = String(user._id);
      family = res.locals.sessionFamily;
    }
    const state = random(),
      nonce = random(),
      verifier = random(),
      binding = random();
    const authorizationUrl = provider.authorizationUrl({
      state,
      nonce,
      challenge: createHash("sha256").update(verifier).digest("base64url"),
      redirectUri,
    });
    await OAuthAttemptModel.create({
      stateHash: hash(state),
      bindingHash: hash(binding),
      nonceHash: hash(nonce),
      verifier,
      redirectUri,
      origin,
      returnTo,
      intent,
      entryPath: body.entryPath,
      actorId,
      sessionFamily: family,
      expiresAt: new Date(Date.now() + 10 * 60 * 1000),
    });
    res.cookie(cookieName(hash(state)), binding, cookie);
    res.json({ authorizationUrl });
  }
  app.post("/api/v1/auth/google/start", limit, (req, res) =>
    begin(req, res, "signin"),
  );
  app.post("/api/v1/auth/google/link", limit, deps.auth, (req, res) =>
    begin(req, res, "link"),
  );
  function confirmationFilter(req: Parameters<RequestHandler>[0]) {
    const origin = req.get("Origin");
    if (!origin || !configured().config.callbacks.has(origin))
      throw new AppError(403, "Open Splitzy to continue Google sign-in.");
    const token = req.cookies[confirmationCookie];
    if (typeof token !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(token))
      return null;
    return { tokenHash: hash(token), origin, expiresAt: { $gt: new Date() } };
  }

  app.post("/api/v1/auth/google/confirm-existing", limit, async (req, res) => {
    const filter = confirmationFilter(req);
    const expired = () =>
      new AppError(
        410,
        "This confirmation expired or was already used. Start Google sign-in again.",
      );
    const conflict = () =>
      new AppError(
        409,
        "A Google account is already connected. Start Google sign-in again.",
      );
    const { password } = z
      .object({ password: z.string().min(1).max(72) })
      .parse(req.body ?? {});
    const challenge = filter && (await GoogleConfirmationModel.findOne(filter));
    if (!challenge) throw expired();

    const actor = await UserModel.findOne({
      _id: challenge.actorId,
      email: challenge.email,
    }).select("+passwordHash +googleSub");
    if (!actor?.passwordHash) throw expired();
    if (actor.googleSub) throw conflict();
    if (!(await bcrypt.compare(password, actor.passwordHash)))
      throw new AppError(401, "That Splitzy password is incorrect. Try again.");

    const session = await mongoose.startSession();
    try {
      await session.withTransaction(async () => {
        const consumed = await GoogleConfirmationModel.findOneAndDelete(
          {
            ...filter,
            _id: challenge._id,
            expiresAt: { $gt: new Date() },
          },
          { session },
        );
        if (!consumed) throw expired();
        const linked = await UserModel.updateOne(
          {
            _id: actor._id,
            email: challenge.email,
            passwordHash: actor.passwordHash,
            googleSub: { $exists: false },
          },
          { $set: { googleSub: challenge.googleSub } },
          { session },
        );
        if (!linked.matchedCount) throw conflict();
      });
    } catch (error) {
      if ((error as { code?: number }).code === 11000) throw conflict();
      throw error;
    } finally {
      await session.endSession();
    }

    res.clearCookie(confirmationCookie, cookie);
    await deps.issue(res, String(actor._id));
    res.json({ returnTo: challenge.returnTo });
  });

  app.post("/api/v1/auth/google/cancel-existing", limit, async (req, res) => {
    const filter = confirmationFilter(req);
    if (filter) await GoogleConfirmationModel.deleteOne(filter);
    res.clearCookie(confirmationCookie, cookie);
    res.sendStatus(204);
  });

  app.get("/api/v1/auth/google/callback", limit, async (req, res) => {
    res.setHeader("Referrer-Policy", "no-referrer");
    let target = deps.origin + "/login";
    let flow: any;
    const finish = (code: string) => {
      const url = new URL(target);
      url.searchParams.set("oauth", code);
      res.redirect(303, url.href);
    };
    try {
      configured();
      if (
        typeof req.query.state !== "string" ||
        !/^[A-Za-z0-9_-]{43}$/.test(req.query.state)
      )
        throw new GoogleAuthError("google_expired");
      const stateHash = hash(req.query.state),
        binding = req.cookies[cookieName(stateHash)];
      res.clearCookie(cookieName(stateHash), cookie);
      if (typeof binding !== "string" || binding.length > 128)
        throw new GoogleAuthError("google_expired");
      flow = await OAuthAttemptModel.findOneAndDelete({
        stateHash,
        bindingHash: hash(binding),
        expiresAt: { $gt: new Date() },
      }).select("+verifier +nonceHash");
      if (!flow) throw new GoogleAuthError("google_expired");
      // Callback routes never trust host/forwarding headers or destinations supplied by Google.
      if (deps.config!.callbacks.get(flow.origin) !== flow.redirectUri)
        throw new GoogleAuthError("google_invalid");
      target = flow.origin + flow.returnTo;
      if (req.query.error) {
        throw new GoogleAuthError(
          req.query.error === "access_denied"
            ? "google_cancelled"
            : "google_unavailable",
        );
      }
      if (
        typeof req.query.code !== "string" ||
        !req.query.code ||
        req.query.code.length > 4096
      )
        throw new GoogleAuthError("google_invalid");
      const identity = await deps.provider!.exchange({
        code: req.query.code,
        verifier: flow.verifier,
        nonceHash: flow.nonceHash,
        redirectUri: flow.redirectUri,
      });
      let userId: string;
      try {
        userId = await resolveGoogleUser(
          identity,
          flow,
          req.cookies.splitzy_refresh,
        );
      } catch (error) {
        if (
          !(error instanceof GoogleAuthError) ||
          error.code !== "google_account_exists" ||
          flow.intent !== "signin"
        )
          throw error;
        const actor = await UserModel.findOne({
          email: identity.email,
          passwordHash: { $type: "string" },
          googleSub: { $exists: false },
        });
        if (!actor) throw new GoogleAuthError("google_link_conflict");

        const token = random();
        await GoogleConfirmationModel.create({
          tokenHash: hash(token),
          actorId: String(actor._id),
          email: identity.email,
          googleSub: identity.sub,
          origin: flow.origin,
          returnTo: flow.returnTo,
          expiresAt: new Date(Date.now() + cookie.maxAge),
        });
        res.cookie(confirmationCookie, token, cookie);
        target =
          flow.origin +
          (flow.entryPath === "/register" ? "/register" : "/login");
        finish(confirmationRequired);
        return;
      }
      if (flow.intent === "link") {
        finish("google_linked");
        return;
      }
      await deps.issue(res, userId);
      res.redirect(303, target);
    } catch (error) {
      // Never log Google errors: provider responses can contain authorization codes and secrets.
      const code =
        error instanceof GoogleAuthError
          ? error.code
          : !deps.config
            ? "google_disabled"
            : "google_unavailable";
      finish(code);
    }
  });
}
async function resolveGoogleUser(
  identity: GoogleIdentity,
  flow: any,
  refresh: unknown,
): Promise<string> {
  const session = await mongoose.startSession();
  let userId = "";
  try {
    await session.withTransaction(async () => {
      if (flow.intent === "link") {
        if (typeof refresh !== "string")
          throw new GoogleAuthError("google_session_changed");
        const current = await SessionModel.findOneAndUpdate(
          {
            tokenHash: hash(refresh),
            userId: flow.actorId,
            family: flow.sessionFamily,
            revoked: false,
            expiresAt: { $gt: new Date() },
          },
          { $inc: { authVersion: 1 } },
          { session, new: true },
        );
        if (!current) throw new GoogleAuthError("google_session_changed");
        const actor = await UserModel.findById(flow.actorId)
          .select("+googleSub")
          .session(session);
        if (!actor || actor.email !== identity.email)
          throw new GoogleAuthError("google_link_mismatch");
        if (actor.googleSub) throw new GoogleAuthError("google_link_conflict");
        const existing = await UserModel.findOne({
          googleSub: identity.sub,
        }).session(session);
        if (existing) throw new GoogleAuthError("google_link_conflict");
        const updated = await UserModel.findOneAndUpdate(
          { _id: actor._id, googleSub: { $exists: false } },
          { $set: { googleSub: identity.sub } },
          { session, new: true },
        );
        if (!updated) throw new GoogleAuthError("google_link_conflict");
        userId = String(actor._id);
      } else {
        const existing = await UserModel.findOne({
          googleSub: identity.sub,
        }).session(session);
        if (existing) {
          userId = String(existing._id);
          return;
        }
        if (await UserModel.exists({ email: identity.email }).session(session))
          throw new GoogleAuthError("google_account_exists");
        const [created] = await UserModel.create(
          [
            {
              name: identity.name,
              email: identity.email,
              googleSub: identity.sub,
            },
          ],
          { session },
        );
        userId = String(created._id);
      }
    });
    return userId;
  } catch (error) {
    if ((error as { code?: number }).code === 11000) {
      if (flow.intent === "link")
        throw new GoogleAuthError("google_link_conflict");
      const existing = await UserModel.findOne({ googleSub: identity.sub });
      if (existing) return String(existing._id);
      throw new GoogleAuthError("google_account_exists");
    }
    throw error;
  } finally {
    await session.endSession();
  }
}
