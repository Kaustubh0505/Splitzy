import { mountWhatsAppAuth } from "./whatsapp-auth";
import { mountAssistant, type Planner } from "./assistant";
import { mountGoogleAuth } from "./google-routes";
import { createGoogleProvider, type GoogleProvider } from "./google-provider";
import type { GoogleConfig } from "./google-config";
import { allowedAppOrigins } from "./origin";
import express, {
  type Request,
  type RequestHandler,
  type Response,
  type NextFunction,
} from "express";
import cookieParser from "cookie-parser";
import helmet from "helmet";
import { rateLimit } from "express-rate-limit";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { randomBytes } from "node:crypto";
import { z, ZodError } from "zod";
import {
  registerSchema,
  loginSchema,
  id,
  groupSchema,
} from "@splitzy/contracts";
import {
  AppError,
  databaseReady,
  McpTokenModel,
  UserModel,
  GroupModel,
  SessionModel,
  plain,
  hash,
  detail,
  createGroup,
  changeGroup,
  createExpense,
  changeExpense,
  recordSettlement,
  reverseSettlement,
  invite,
  acceptInvite,
  revokeInvite,
  removeMember,
} from "@splitzy/application";
export function createApp(
  secret: string,
  origin = "http://localhost:3100",
  options: {
    demoMode?: boolean;
    whatsappNumber?: () => string | undefined;
    whatsappPairing?: RequestHandler;
    assistantPlanner?: Planner;
    allowLoopbackAliases?: boolean;
    google?: GoogleConfig;
    googleProvider?: GoogleProvider;
  } = {},
) {
  if (secret.length < 32)
    throw new Error("JWT_SECRET must contain at least 32 characters.");
  const origins = allowedAppOrigins(
    origin,
    process.env.NODE_ENV !== "production" &&
      options.allowLoopbackAliases !== false,
  );
  const app = express();
  app.disable("x-powered-by");
  app.use(helmet());
  app.use(express.json({ limit: "100kb" }));
  app.use(cookieParser());
  app.use((req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    if (
      !["GET", "HEAD", "OPTIONS"].includes(req.method) &&
      req.headers.origin &&
      !origins.has(req.headers.origin)
    ) {
      next(new AppError(403, "Request origin is not allowed.", "FORBIDDEN"));
      return;
    }
    next();
  });
  const cookie = {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax" as const,
    path: "/",
  };
  const setAuth = (
    res: Response,
    userId: string,
    sessionId: string,
    refresh: string,
  ) => {
    res.cookie(
      "splitzy_access",
      jwt.sign({ sub: userId, sid: sessionId }, secret, {
        expiresIn: "15m",
        issuer: "splitzy",
        audience: "splitzy-web",
      }),
      { ...cookie, maxAge: 15 * 60 * 1000 },
    );
    res.cookie("splitzy_refresh", refresh, {
      ...cookie,
      maxAge: 14 * 86400000,
    });
  };
  async function issue(
    res: Response,
    userId: string,
    family = randomBytes(16).toString("hex"),
  ) {
    const token = randomBytes(48).toString("hex");
    const s = await SessionModel.create({
      userId,
      tokenHash: hash(token),
      expiresAt: new Date(Date.now() + 14 * 86400000),
      family,
    });
    setAuth(res, userId, String(s._id), token);
  }
  const auth = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const decoded = jwt.verify(req.cookies.splitzy_access ?? "", secret, {
        issuer: "splitzy",
        audience: "splitzy-web",
      }) as jwt.JwtPayload;
      const s = await SessionModel.findOne({
        _id: decoded.sid,
        userId: decoded.sub,
        revoked: false,
        expiresAt: { $gt: new Date() },
      });
      if (!s) throw new Error();
      res.locals.actor = String(decoded.sub);
      res.locals.sessionFamily = s.family;
      next();
    } catch {
      next(new AppError(401, "Please sign in to continue.", "UNAUTHENTICATED"));
    }
  };
  const authLimit = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 30,
    skipSuccessfulRequests: true,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: {
      error: { message: "Too many sign-in attempts. Try again in 15 minutes." },
    },
  });
  app.use(
    "/api/v1",
    rateLimit({
      windowMs: 60000,
      limit: 300,
      standardHeaders: "draft-8",
      legacyHeaders: false,
    }),
  );
  app.get(["/health", "/ping"], (_req, res) =>
    res.json({ ok: true, milestone: 1 }),
  );
  app.get("/health/ready", (_req, res) => {
    const ready = databaseReady();
    res
      .status(ready ? 200 : 503)
      .json({ ok: ready, database: ready ? "connected" : "unavailable" });
  });
  app.get("/api/v1/config", (_req, res) =>
    res.json({
      demoMode: options.demoMode === true,
      googleAuthEnabled: !!options.google,
      ...(options.whatsappNumber?.()
        ? { whatsappNumber: options.whatsappNumber() }
        : {}),
    }),
  );

  if (options.whatsappNumber)
    mountWhatsAppAuth(app, {
      number: options.whatsappNumber,
      secret,
      auth,
      limit: authLimit,
      issue,
    });
  if (options.whatsappPairing)
    app.get("/ops/whatsapp/pair", options.whatsappPairing);

  mountGoogleAuth(app, {
    origin,
    config: options.google,
    provider: options.google
      ? (options.googleProvider ?? createGoogleProvider(options.google))
      : undefined,
    cookie,
    auth,
    issue,
  });
  app.post("/api/v1/auth/register", authLimit, async (req, res) => {
    const data = registerSchema.parse(req.body);
    if (data.email.endsWith("@whatsapp.invalid"))
      throw new AppError(400, "Enter your own email address.");
    if (await UserModel.exists({ email: data.email }))
      throw new AppError(
        409,
        "An account with this email already exists. Sign in instead.",
        "CONFLICT",
      );
    const u = await UserModel.create({
      name: data.name,
      email: data.email,
      passwordHash: await bcrypt.hash(data.password, 12),
    });
    await issue(res, String(u._id));
    res.status(201).json(plain(u));
  });
  app.post("/api/v1/auth/login", authLimit, async (req, res) => {
    const data = loginSchema.parse(req.body);
    const u = await UserModel.findOne({ email: data.email }).select(
      "+passwordHash",
    );
    if (
      !u ||
      !u.passwordHash ||
      !(await bcrypt.compare(data.password, u.passwordHash))
    )
      throw new AppError(
        401,
        "Email or password is incorrect.",
        "UNAUTHENTICATED",
      );
    await issue(res, String(u._id));
    res.json(plain(u));
  });
  app.post("/api/v1/auth/refresh", async (req, res) => {
    const token = req.cookies.splitzy_refresh;
    if (!token)
      throw new AppError(401, "Your session expired. Please sign in again.");
    const s = await SessionModel.findOneAndUpdate(
      {
        tokenHash: hash(token),
        revoked: false,
        expiresAt: { $gt: new Date() },
      },
      { $set: { revoked: true } },
      { new: false },
    );
    if (!s) {
      const used = await SessionModel.findOne({ tokenHash: hash(token) });
      if (used)
        await SessionModel.updateMany(
          { family: used.family },
          { $set: { revoked: true } },
        );
      res.clearCookie("splitzy_access", cookie);
      res.clearCookie("splitzy_refresh", cookie);
      throw new AppError(401, "Your session expired. Please sign in again.");
    }
    await issue(res, s.userId, s.family);
    res.json({ ok: true });
  });
  app.post("/api/v1/auth/logout", async (req, res) => {
    if (req.cookies.splitzy_refresh) {
      const s = await SessionModel.findOne({
        tokenHash: hash(req.cookies.splitzy_refresh),
      });
      if (s)
        await SessionModel.updateMany(
          { family: s.family },
          { $set: { revoked: true } },
        );
    }
    res.clearCookie("splitzy_access", cookie);
    res.clearCookie("splitzy_refresh", cookie);
    res.json({ ok: true });
  });
  app.get("/api/v1/auth/me", auth, async (_req, res) => {
    const u = await UserModel.findById(res.locals.actor);
    if (!u) throw new AppError(401, "Account no longer exists.");
    res.json(plain(u));
  });
  app.use("/api/v1", auth);
  app.post("/api/v1/mcp/tokens", async (req, res) => {
    const data = z
      .object({
        name: z.string().trim().min(1).max(60),
        scopes: z
          .array(z.enum(["read", "write"]))
          .min(1)
          .max(2)
          .default(["read"]),
        days: z.number().int().min(1).max(30).default(7),
      })
      .parse(req.body ?? {});
    if (!data.scopes.includes("read"))
      throw new AppError(400, "Read scope is required.");
    if (
      (await McpTokenModel.countDocuments({
        actorId: res.locals.actor,
        revoked: false,
        expiresAt: { $gt: new Date() },
      })) >= 20
    )
      throw new AppError(
        429,
        "Revoke an unused MCP token before creating another.",
      );
    const token = "szm_" + randomBytes(32).toString("base64url");
    const entry = await McpTokenModel.create({
      actorId: res.locals.actor,
      name: data.name,
      scopes: data.scopes,
      tokenHash: hash(token),
      expiresAt: new Date(Date.now() + data.days * 86400000),
    });
    res.status(201).json({
      id: String(entry._id),
      token,
      scopes: entry.scopes,
      expiresAt: entry.expiresAt,
    });
  });
  app.get("/api/v1/mcp/tokens", async (_req, res) =>
    res.json(
      (
        await McpTokenModel.find({
          actorId: res.locals.actor,
          revoked: false,
          expiresAt: { $gt: new Date() },
        })
      ).map((t) => ({
        id: String(t._id),
        name: t.name,
        scopes: t.scopes,
        expiresAt: t.expiresAt,
      })),
    ),
  );
  app.delete("/api/v1/mcp/tokens/:id", async (req, res) => {
    const result = await McpTokenModel.updateOne(
      { _id: id.parse(req.params.id), actorId: res.locals.actor },
      { $set: { revoked: true } },
    );
    if (!result.matchedCount) throw new AppError(404, "Token not found.");
    res.json({ revoked: true });
  });

  mountAssistant(app, options.assistantPlanner);
  const actor = (res: Response) => res.locals.actor as string;
  const key = (req: Request) => req.header("Idempotency-Key") ?? "";
  const param = (req: Request, name: string) => id.parse(req.params[name]);
  const version = z.number().int().positive();
  app.get("/api/v1/groups", async (_req, res) =>
    res.json(
      (
        await GroupModel.find({ members: actor(res) }).sort({ createdAt: -1 })
      ).map(plain),
    ),
  );
  app.post("/api/v1/groups", async (req, res) =>
    res.status(201).json(await createGroup(actor(res), req.body, key(req))),
  );
  app.get("/api/v1/groups/:groupId", async (req, res) =>
    res.json(await detail(actor(res), param(req, "groupId"))),
  );
  app.patch("/api/v1/groups/:groupId", async (req, res) => {
    const data = groupSchema
      .partial()
      .pick({ name: true, description: true })
      .extend({ version, archived: z.boolean().optional() })
      .parse(req.body);
    res.json(
      await changeGroup(actor(res), param(req, "groupId"), data, key(req)),
    );
  });
  app.post("/api/v1/groups/:groupId/expenses", async (req, res) =>
    res
      .status(201)
      .json(
        await createExpense(
          actor(res),
          param(req, "groupId"),
          req.body,
          key(req),
        ),
      ),
  );
  app.patch("/api/v1/groups/:groupId/expenses/:expenseId", async (req, res) => {
    const data = z
      .object({
        version,
        expense: z.unknown().optional(),
        reverse: z.boolean().optional(),
        restore: z.boolean().optional(),
      })
      .refine(
        (v) =>
          [
            v.expense !== undefined,
            v.reverse === true,
            v.restore === true,
          ].filter(Boolean).length === 1,
        "Choose exactly one expense action",
      )
      .parse(req.body);
    res.json(
      await changeExpense(
        actor(res),
        param(req, "groupId"),
        param(req, "expenseId"),
        data,
        key(req),
      ),
    );
  });
  app.post("/api/v1/groups/:groupId/settlements", async (req, res) =>
    res
      .status(201)
      .json(
        await recordSettlement(
          actor(res),
          param(req, "groupId"),
          req.body,
          key(req),
        ),
      ),
  );
  app.patch(
    "/api/v1/groups/:groupId/settlements/:settlementId",
    async (req, res) => {
      const data = z
        .object({ version, reverse: z.literal(true) })
        .parse(req.body);
      res.json(
        await reverseSettlement(
          actor(res),
          param(req, "groupId"),
          param(req, "settlementId"),
          data.version,
          key(req),
        ),
      );
    },
  );
  app.post("/api/v1/groups/:groupId/invitations", async (req, res) =>
    res
      .status(201)
      .json(await invite(actor(res), param(req, "groupId"), key(req))),
  );
  app.delete(
    "/api/v1/groups/:groupId/invitations/:inviteId",
    async (req, res) =>
      res.json(
        await revokeInvite(
          actor(res),
          param(req, "groupId"),
          param(req, "inviteId"),
          key(req),
        ),
      ),
  );
  app.post("/api/v1/invitations/accept", async (req, res) => {
    const { token } = z
      .object({ token: z.string().regex(/^[a-f0-9]{64}$/) })
      .parse(req.body);
    res.json(await acceptInvite(actor(res), token, key(req)));
  });
  app.delete("/api/v1/groups/:groupId/members/:userId", async (req, res) =>
    res.json(
      await removeMember(
        actor(res),
        param(req, "groupId"),
        param(req, "userId"),
        key(req),
      ),
    ),
  );
  app.use((_req, _res, next) =>
    next(new AppError(404, "Endpoint not found.", "NOT_FOUND")),
  );
  app.use((error: any, _req: Request, res: Response, _next: NextFunction) => {
    if (error instanceof ZodError) {
      res.status(400).json({
        error: {
          code: "VALIDATION",
          message: error.issues
            .map((i) => `${i.path.join(".") || "Input"}: ${i.message}`)
            .join("; "),
        },
      });
      return;
    }
    if (error instanceof AppError) {
      res
        .status(error.status)
        .json({ error: { code: error.code, message: error.message } });
      return;
    }
    if (error.code === 11000) {
      res.status(409).json({
        error: {
          code: "CONFLICT",
          message: "This record already exists. Refresh and try again.",
        },
      });
      return;
    }
    if (error.type === "entity.parse.failed") {
      res
        .status(400)
        .json({ error: { message: "Request body must be valid JSON." } });
      return;
    }
    if (
      error instanceof Error &&
      /shares|participants?|payer|split parts/i.test(error.message)
    ) {
      res
        .status(400)
        .json({ error: { code: "VALIDATION", message: error.message } });
      return;
    }
    console.error(error);
    res.status(500).json({
      error: {
        code: "INTERNAL",
        message: "The request could not be completed. Please try again.",
      },
    });
  });
  return app;
}
