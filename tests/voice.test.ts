import { afterEach, beforeEach, expect, it, vi } from "vitest";
import request from "supertest";
import { createApp } from "../apps/api/src/app";
import { member } from "../packages/application/src/index";
import { createRequire } from "node:module";
const jwt = createRequire(new URL("../apps/api/package.json", import.meta.url))(
  "jsonwebtoken",
);
import { cloudflareVoice } from "../apps/api/src/voice";

vi.mock("../packages/application/src/index", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("../packages/application/src/index")
  >()),
  member: vi.fn(),
  SessionModel: { findOne: () => ({ family: "test" }) },
}));
const secret = "voice-tests-use-disposable-credentials-only";
const group = "012345678901234567890123";
const endpoint = "/api/v1/assistant/transcribe?groupId=" + group;
const provider = vi.fn();
function wave(samples = 1000) {
  const buf = Buffer.alloc(44 + samples * 2);
  buf.write("RIFF");
  buf.writeUInt32LE(buf.length - 8, 4);
  buf.write("WAVEfmt ", 8);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(16000, 24);
  buf.writeUInt32LE(32000, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write("data", 36);
  buf.writeUInt32LE(samples * 2, 40);
  buf.writeInt16LE(100, 44);
  return buf;
}
const app = () =>
  createApp(secret, "http://localhost:3100", { assistantPlanner: vi.fn() });
const cookie = () =>
  "splitzy_access=" +
  jwt.sign({ sub: group, sid: group }, secret, {
    issuer: "splitzy",
    audience: "splitzy-web",
  });
const upload = (audio: Buffer) =>
  request(app())
    .post(endpoint)
    .set("Cookie", cookie())
    .type("audio/wav")
    .send(audio);
beforeEach(() => {
  vi.stubEnv("CLOUDFLARE_ACCOUNT_ID", "a".repeat(32));
  vi.stubEnv("CLOUDFLARE_API_TOKEN", "test-only");
  vi.stubGlobal("fetch", provider);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.resetAllMocks();
});
it("transcribes a member's clip with one scoped provider call", async () => {
  provider.mockResolvedValue(
    Response.json({ success: true, result: { text: " split five hundred " } }),
  );
  const wav = wave();
  expect((await upload(wav)).body).toEqual({ text: "split five hundred" });
  expect(member).toHaveBeenCalledWith(group, group);
  expect(provider).toHaveBeenCalledTimes(1);
  const [url, options] = provider.mock.calls[0];
  expect(url).toContain("/ai/run/@cf/openai/whisper-large-v3-turbo");
  expect(JSON.parse(options.body)).toEqual({
    audio: wav.toString("base64"),
    task: "transcribe",
    language: "en",
    vad_filter: true,
  });
});
it("blocks uploads before provider access for signed-out users, hostile origins and revoked membership", async () => {
  const { AppError } = await import("../packages/application/src/index");
  expect(
    (await request(app()).post(endpoint).type("audio/wav").send(wave())).status,
  ).toBe(401);
  expect(
    (
      await request(app())
        .post(endpoint)
        .set("Cookie", cookie())
        .set("Origin", "https://other.test")
        .type("audio/wav")
        .send(wave())
    ).status,
  ).toBe(403);
  vi.mocked(member).mockRejectedValueOnce(
    new AppError(404, "Group not found."),
  );
  expect((await upload(wave())).status).toBe(404);
  expect(provider).not.toHaveBeenCalled();
});
it("rejects silence, invalid WAV metadata and oversized bodies locally", async () => {
  expect((await upload(wave().fill(0, 44))).status).toBe(422);
  expect((await upload(Buffer.from("invalid"))).status).toBe(400);
  const stereo = wave();
  stereo.writeUInt16LE(2, 22);
  expect((await upload(stereo)).status).toBe(400);
  expect((await upload(wave(480001))).status).toBe(413);
  expect(provider).not.toHaveBeenCalled();
});
it("keeps typed chat enabled without voice credentials", async () => {
  vi.stubEnv("CLOUDFLARE_API_TOKEN", "");
  expect(
    (
      await request(app())
        .get("/api/v1/assistant/config")
        .set("Cookie", cookie())
    ).body,
  ).toEqual({ enabled: true, voiceEnabled: false });
  expect((await upload(wave())).status).toBe(503);
  expect(provider).not.toHaveBeenCalled();
});
it.each([
  [429, 429],
  [500, 503],
])("sanitizes provider HTTP %i without retries", async (status, expected) => {
  provider.mockResolvedValue(
    new Response("sensitive provider details", { status }),
  );
  const reply = await upload(wave());
  expect(reply.status).toBe(expected);
  expect(reply.text).not.toContain("sensitive");
  expect(provider).toHaveBeenCalledTimes(1);
});
it.each([401, 403])(
  "explains Workers AI access errors (HTTP %i) without expiring the Splitzy session",
  async (status) => {
    provider.mockResolvedValue(
      Response.json(
        {
          success: false,
          errors: [{ code: 10000, message: "sensitive provider details" }],
        },
        { status },
      ),
    );
    const reply = await upload(wave());
    expect(reply.status).toBe(503);
    expect(reply.body.error.message).toContain("Workers AI access");
    expect(reply.text).not.toContain("sensitive");
    expect(provider).toHaveBeenCalledTimes(1);
  },
);
it("handles a silent transcription and enforces the provider deadline", async () => {
  provider.mockResolvedValueOnce(
    Response.json({ success: true, result: { text: " " } }),
  );
  expect((await upload(wave())).status).toBe(422);
  const deadline = vi
    .spyOn(AbortSignal, "timeout")
    .mockReturnValue(AbortSignal.abort());
  provider.mockRejectedValueOnce(new Error("private"));
  await expect(
    cloudflareVoice()!(wave(), new AbortController().signal),
  ).rejects.toMatchObject({ status: 504 });
  expect(deadline).toHaveBeenCalledWith(15000);
});
