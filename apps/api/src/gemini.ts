import { AppError } from "@splitzy/application";
import { setTimeout as delay } from "node:timers/promises";
import { z } from "zod";
import type { Planner } from "./assistant";
import { wireSchema } from "./interpretation";
import { annotateTrace, traceSpan } from "./tracing";

export const geminiModel = () =>
  process.env.GEMINI_MODEL?.trim() || "gemini-3.5-flash-lite";

const requestTimeoutMs = 10_000;

// Keep Google’s output grammar small. The server still enforces all Zod constraints.
const responseJsonSchema = JSON.parse(
  JSON.stringify(z.toJSONSchema(wireSchema), (key, value) => {
    if (
      ["$schema", "pattern", "minLength", "maxLength", "maxItems"].includes(key)
    )
      return undefined;
    if (value && typeof value === "object" && "const" in value) {
      const { const: literal, ...schema } = value;
      return { ...schema, enum: [literal] };
    }
    if (value && typeof value === "object" && "oneOf" in value) {
      const { oneOf, ...schema } = value;
      return { ...schema, anyOf: oneOf };
    }
    return value;
  }),
);

type GeminiResponse = {
  candidates?: {
    finishReason?: string;
    content?: { parts?: { text?: string; thought?: boolean }[] };
  }[];
  usageMetadata?: {
    promptTokenCount?: number;
    candidatesTokenCount?: number;
    thoughtsTokenCount?: number;
    totalTokenCount?: number;
  };
};

export function geminiPlanner(): Planner | undefined {
  const key = process.env.GEMINI_API_KEY?.trim();
  if (!key) return;
  const model = geminiModel();
  return (messages, options) =>
    traceSpan(
      "gemini.attempt",
      async () => {
        try {
          const deadline = Math.min(
            options?.deadline ?? Infinity,
            Date.now() + requestTimeoutMs,
          );
          const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
          const init = {
            method: "POST",
            headers: {
              "x-goog-api-key": key,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              systemInstruction: {
                parts: messages
                  .filter((message) => message.role === "system")
                  .map(({ content }) => ({ text: content })),
              },
              contents: messages
                .filter((message) => message.role !== "system")
                .map(({ role, content }) => ({
                  role: role === "assistant" ? "model" : "user",
                  parts: [{ text: content }],
                })),
              generationConfig: {
                responseMimeType: "application/json",
                responseJsonSchema,
                ...(/^gemini-[34]\b/.test(model)
                  ? { thinkingConfig: { thinkingLevel: "LOW" } }
                  : {}),
              },
            }),
          };
          const request = () =>
            fetch(url, {
              ...init,
              signal: AbortSignal.timeout(Math.max(1, deadline - Date.now())),
            });
          let response = await request();
          if (
            [502, 503, 504].includes(response.status) &&
            deadline - Date.now() > 2500
          ) {
            await response.body?.cancel();
            await delay(1000 + Math.random() * 200);
            annotateTrace({ attempt: 2 });
            response = await request();
          }
          if (!response.ok) {
            const message =
              response.status === 429
                ? "Gemini rate limit reached. Try again later."
                : response.status === 401 || response.status === 403
                  ? "Gemini denied access. Check GEMINI_API_KEY and project permissions."
                  : response.status === 404
                    ? "The configured Gemini model is unavailable. Check GEMINI_MODEL."
                    : response.status >= 500
                      ? "Gemini is temporarily unavailable. Try again in a moment."
                      : "Gemini rejected the request. Check the bot's model configuration.";
            throw Object.assign(new AppError(503, message, "AI_UNAVAILABLE"), {
              providerStatus: response.status,
            });
          }
          const body = (await response.json()) as GeminiResponse;
          const usage = body.usageMetadata;
          if (usage) {
            annotateTrace({
              input_tokens: usage.promptTokenCount,
              output_tokens:
                (usage.candidatesTokenCount ?? 0) +
                (usage.thoughtsTokenCount ?? 0),
              total_tokens: usage.totalTokenCount,
            });
            options?.usage?.(usage);
          }
          const candidate = body.candidates?.[0];
          if (candidate?.finishReason === "MAX_TOKENS")
            throw new SyntaxError("Truncated model output");
          if (!candidate || candidate.finishReason !== "STOP") {
            throw new AppError(
              503,
              "Gemini did not return an answer. Try rephrasing your message.",
              "AI_UNAVAILABLE",
            );
          }
          const output =
            candidate.content?.parts
              ?.filter((part) => !part.thought)
              .map((part) => part.text ?? "")
              .join("") ?? "";
          return wireSchema.parse(JSON.parse(output)).decision;
        } catch (error) {
          if (
            error instanceof AppError ||
            error instanceof SyntaxError ||
            error instanceof z.ZodError
          )
            throw error;
          if (error instanceof Error && error.name === "TimeoutError") {
            throw Object.assign(
              new AppError(
                503,
                "Gemini took too long to reply. Try again in a moment.",
                "AI_UNAVAILABLE",
              ),
              { providerStatus: 504 },
            );
          }
          throw new AppError(
            503,
            "Gemini is temporarily unavailable. Try again later.",
            "AI_UNAVAILABLE",
          );
        }
      },
      { messages },
      { model },
    );
}
