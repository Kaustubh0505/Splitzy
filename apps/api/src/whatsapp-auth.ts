import { createHmac, randomBytes, randomInt } from "node:crypto";
import type { Express, Request, RequestHandler, Response } from "express";
import mongoose from "mongoose";
import { z } from "zod";
import {
  AppError,
  UserModel,
  WhatsAppChallengeModel,
  WhatsAppChatModel,
  hash,
  plain,
} from "@splitzy/application";

export const whatsappLink = (number: string, message: string) =>
  `https://wa.me/${number}?text=${encodeURIComponent(message)}`;

export const deviceLoginCodePattern = /^SZ-(?:[0-9A-F]{4}-){3}[0-9A-F]{4}$/i;

const deviceCookieName = "splitzy_whatsapp_request";
const deviceLifetime = 5 * 60_000;
const hmac = (secret: string, value: string) =>
  createHmac("sha256", secret).update(value).digest();

function displayCode(secret: string, proof: string) {
  const code = hmac(secret, "whatsapp-display:" + proof)
    .subarray(0, 8)
    .toString("hex")
    .toUpperCase();
  return "SZ-" + code.replace(/(.{4})(?=.)/g, "$1-");
}

export const deviceApprovalHash = (secret: string, code: string) =>
  hmac(secret, "whatsapp-approve:" + code.toUpperCase()).toString("hex");

export const legacyWhatsAppChallengeFilter = {
  device: { $ne: true },
  devicePhoneHash: { $exists: false },
};

function deviceBinding(req: Request) {
  const raw: unknown = req.cookies[deviceCookieName];
  if (typeof raw !== "string") return;
  const parts = /^([\w-]{32})\.([\w-]{43})$/.exec(raw);
  if (parts) return { id: parts[1], proof: parts[2] };
}

export function mountWhatsAppAuth(
  app: Express,
  options: {
    number: () => string | undefined;
    secret: string;
    auth: RequestHandler;
    limit: RequestHandler;
    issue: (res: Response, actor: string) => Promise<void>;
  },
) {
  const base = "/api/v1/auth/whatsapp";
  const enabled = () => {
    const number = options.number();
    if (!number)
      throw new AppError(503, "The local WhatsApp listener is unavailable.");
    return number;
  };
  function start(link: boolean): RequestHandler {
    return async (_req, res) => {
      const number = enabled();
      const id = randomBytes(24).toString("base64url");
      const proof = randomBytes(32).toString("base64url");
      const code = String(randomInt(100000, 1000000));
      await WhatsAppChallengeModel.create({
        _id: hash(id),
        proofHash: hash(proof),
        approvalHash: hash(hash(id) + code),
        ...(link ? { linkActor: res.locals.actor } : {}),
        expiresAt: new Date(Date.now() + 5 * 60_000),
      });
      res.json({ id, proof, code, url: whatsappLink(number, `LOGIN ${id}`) });
    };
  }
  function finish(link: boolean): RequestHandler {
    return async (req, res) => {
      enabled();
      const { id, proof } = z
        .object({
          id: z.string().regex(/^[\w-]{32}$/),
          proof: z.string().regex(/^[\w-]{43}$/),
        })
        .parse(req.body);
      const filter = {
        _id: hash(id),
        proofHash: hash(proof),
        linkActor: link ? res.locals.actor : { $exists: false },
        ...legacyWhatsAppChallengeFilter,
        expiresAt: { $gt: new Date() },
      };
      const request = await WhatsAppChallengeModel.findOne(filter);
      if (!request)
        throw new AppError(410, "This request expired. Start again.");
      if (!request.chatId) return void res.json({ pending: true });
      const user = await mongoose.connection.transaction(async (session) => {
        const claimed = await WhatsAppChallengeModel.findOneAndDelete(filter, {
          session,
        });
        if (!claimed?.chatId)
          throw new AppError(410, "This request expired. Start again.");
        const actor = link ? res.locals.actor : claimed.actorId;
        const user = await UserModel.findById(actor).session(session);
        if (!user)
          throw new AppError(401, "Your Splitzy account is unavailable.");
        const chat = await WhatsAppChatModel.findById(claimed.chatId).session(
          session,
        );
        if (!chat || (link ? !!chat.actorId : chat.actorId !== actor))
          throw new AppError(
            409,
            "This WhatsApp account is already linked or its link has changed.",
          );
        if (link) {
          if (
            await WhatsAppChatModel.exists({ actorId: actor }).session(session)
          )
            throw new AppError(
              409,
              "Your Splitzy account already has a WhatsApp connection.",
            );
          chat.actorId = actor;
          chat.onboarding = undefined;
          await chat.save({ session });
        }
        return user;
      });
      if (!link) await options.issue(res, String(user._id));
      res.json({ user: plain(user) });
    };
  }
  const deviceBase = base + "/device";
  const deviceCookie = {
    httpOnly: true,
    sameSite: "strict" as const,
    secure: process.env.NODE_ENV === "production",
    path: deviceBase,
  };

  function deviceFilter(binding: { id: string; proof: string }) {
    return {
      _id: hash(binding.id),
      proofHash: hash(binding.proof),
      device: true,
      expiresAt: { $gt: new Date() },
    };
  }

  app.post(deviceBase + "/start", options.limit, async (_req, res) => {
    const number = enabled();
    const expiresAt = new Date(Date.now() + deviceLifetime);
    for (let attempt = 0; attempt < 3; attempt++) {
      const id = randomBytes(24).toString("base64url");
      const proof = randomBytes(32).toString("base64url");
      const code = displayCode(options.secret, proof);
      try {
        await WhatsAppChallengeModel.create({
          _id: hash(id),
          proofHash: hash(proof),
          approvalHash: deviceApprovalHash(options.secret, code),
          device: true,
          expiresAt,
        });
      } catch (error) {
        if ((error as { code?: number }).code !== 11000) throw error;
        continue;
      }
      res.cookie(deviceCookieName, id + "." + proof, {
        ...deviceCookie,
        maxAge: deviceLifetime,
      });
      return void res.json({ code, url: `https://wa.me/${number}` });
    }
    throw new AppError(503, "Could not generate a WhatsApp code. Try again.");
  });

  app.post(deviceBase + "/finish", async (req, res) => {
    const binding = deviceBinding(req);
    if (!binding) return void res.json({});
    const filter = deviceFilter(binding);
    const challenge = await WhatsAppChallengeModel.findOne(filter);
    if (!challenge) return void res.json({});
    if (challenge.consumedAt) return void res.json({ completed: true });
    if (!challenge.chatId) {
      const number = enabled();
      return void res.json({
        code: displayCode(options.secret, binding.proof),
        url: `https://wa.me/${number}`,
      });
    }
    const consumedAt = new Date();
    const claimed = await WhatsAppChallengeModel.findOneAndUpdate(
      { ...filter, consumedAt: { $exists: false }, chatId: challenge.chatId },
      { $set: { consumedAt } },
    );
    if (!claimed) return void res.json({ completed: true });
    try {
      const chat = await WhatsAppChatModel.findOne({
        _id: claimed.chatId,
        actorId: claimed.actorId,
      });
      const user = chat && (await UserModel.findById(chat.actorId));
      if (!user)
        throw new AppError(
          409,
          "That WhatsApp account is unavailable. Start a new sign-in.",
        );
      await options.issue(res, String(user._id));
      res.json({ user: plain(user) });
    } catch (error) {
      await WhatsAppChallengeModel.updateOne(
        { _id: claimed._id, consumedAt },
        { $unset: { consumedAt: 1 } },
      );
      throw error;
    }
  });

  app.post(deviceBase + "/cancel", async (req, res) => {
    const binding = deviceBinding(req);
    if (binding)
      await WhatsAppChallengeModel.deleteOne({
        ...deviceFilter(binding),
        consumedAt: { $exists: false },
      });
    res.clearCookie(deviceCookieName, deviceCookie);
    res.json({ ok: true });
  });

  app.post(base + "/start", options.limit, start(false));
  app.post(base + "/finish", finish(false));
  app.post(base + "/link/start", options.limit, options.auth, start(true));
  app.post(base + "/link/finish", options.auth, finish(true));
}
