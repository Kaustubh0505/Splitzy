import express, { type Express } from "express";
import { AppError, member } from "@splitzy/application";
import { id } from "@splitzy/contracts";

const maxBytes = 44 + 30 * 16000 * 2;
const silence = () =>
  new AppError(422, "No speech detected. Try speaking again.");

function validateRecording(wav: Buffer) {
  // The Splitzy recorder writes a canonical 44-byte PCM header.
  const size = wav.length;
  if (
    size <= 44 ||
    size > maxBytes ||
    size % 2 ||
    wav.toString("ascii", 0, 4) !== "RIFF" ||
    wav.readUInt32LE(4) !== size - 8 ||
    wav.toString("ascii", 8, 16) !== "WAVEfmt " ||
    wav.readUInt32LE(16) !== 16 ||
    wav.readUInt16LE(20) !== 1 ||
    wav.readUInt16LE(22) !== 1 ||
    wav.readUInt32LE(24) !== 16000 ||
    wav.readUInt32LE(28) !== 32000 ||
    wav.readUInt16LE(32) !== 2 ||
    wav.readUInt16LE(34) !== 16 ||
    wav.toString("ascii", 36, 40) !== "data" ||
    wav.readUInt32LE(40) !== size - 44
  ) {
    throw new AppError(400, "Record a new voice message of up to 30 seconds.");
  }
  if (!wav.subarray(44).some((byte) => byte !== 0)) throw silence();
}

export function cloudflareVoice(env = process.env) {
  const account = env.CLOUDFLARE_ACCOUNT_ID?.trim();
  const token = env.CLOUDFLARE_API_TOKEN?.trim();
  if (!account || !/^[a-f\d]{32}$/i.test(account) || !token) return undefined;
  const endpoint = `https://api.cloudflare.com/client/v4/accounts/${account}/ai/run/@cf/openai/whisper-large-v3-turbo`;
  return async (wav: Buffer, disconnected: AbortSignal) => {
    const timeout = AbortSignal.timeout(15000);
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: {
          Authorization: "Bearer " + token,
          "Content-Type": "application/json",
        },
        signal: AbortSignal.any([timeout, disconnected]),
        body: JSON.stringify({
          audio: wav.toString("base64"),
          task: "transcribe",
          language: "en",
          vad_filter: true,
        }),
      });
      if (response.status === 401 || response.status === 403)
        throw new AppError(
          503,
          "Cloudflare denied voice transcription. Check that the configured API token has Workers AI access for this account.",
        );
      if (response.status === 429)
        throw new AppError(
          429,
          "Voice limit reached. Type your message or try again later.",
        );
      if (!response.ok) throw new Error();
      const data = await response.json();
      if (data.success !== true || typeof data.result?.text !== "string")
        throw new Error();
      const text = data.result.text.trim();
      if (!text) throw silence();
      if (text.length > 2000)
        throw new AppError(422, "Please record a shorter voice message.");
      return text as string;
    } catch (error) {
      if (error instanceof AppError) throw error;
      if (timeout.aborted)
        throw new AppError(
          504,
          "Transcription timed out. Type your message or try again.",
        );
      throw new AppError(
        503,
        "Voice transcription is unavailable. You can still type your message.",
      );
    }
  };
}

export function mountVoice(
  app: Express,
  base: string,
  transcribe: ReturnType<typeof cloudflareVoice>,
) {
  const parseWav = express.raw({
    type: "audio/wav",
    limit: maxBytes,
    inflate: false,
  });
  app.post(
    base + "/transcribe",
    async (req, res, next) => {
      if (!transcribe)
        throw new AppError(503, "Voice transcription is unavailable.");
      await member(res.locals.actor, id.parse(req.query.groupId));
      if (
        !req.is("audio/wav") ||
        (req.header("content-encoding") &&
          req.header("content-encoding") !== "identity")
      )
        throw new AppError(415, "Voice input requires WAV audio.");
      parseWav(req, res, (error) =>
        next(
          error
            ? new AppError(
                error.type === "entity.too.large" ? 413 : 400,
                "Invalid or oversized voice recording.",
              )
            : undefined,
        ),
      );
    },
    async (req, res) => {
      validateRecording(req.body);
      const controller = new AbortController();
      const cancel = () => controller.abort();
      res.once("close", cancel);
      try {
        const text = await transcribe!(req.body, controller.signal);
        if (!res.destroyed) res.json({ text });
      } finally {
        res.off("close", cancel);
      }
    },
  );
}
