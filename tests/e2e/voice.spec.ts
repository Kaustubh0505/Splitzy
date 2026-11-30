import { expect, test, type Page } from "@playwright/test";

const actor = "000000000000000000000001";
const groups = ["Goa Trip", "Home"].map((name, i) => ({
  id: "00000000000000000000001" + i,
  name,
  members: [actor],
  ownerId: actor,
  version: 1,
  archived: false,
}));

async function setup(
  page: Page,
  options: { deny?: boolean; hold?: Promise<void> } = {},
) {
  const turns: string[] = [],
    uploads: string[] = [],
    decisions: string[] = [];
  const transcripts = ["split 500 equally", "actually Rahul paid", "for lunch"];
  await page.addInitScript(
    ({ deny }) => {
      Object.defineProperty(navigator.mediaDevices, "getUserMedia", {
        value: async () => {
          if (deny) throw new DOMException("denied", "NotAllowedError");
          const audio = new AudioContext();
          await audio.resume();
          const oscillator = audio.createOscillator();
          const output = audio.createMediaStreamDestination();
          oscillator.connect(output);
          oscillator.start();
          const track = output.stream.getAudioTracks()[0];
          const stop = track.stop.bind(track);
          track.stop = () => {
            stop();
            if (audio.state !== "closed") void audio.close();
          };
          return output.stream;
        },
      });
    },
    { deny: options.deny === true },
  );
  await page.route("**/api/v1/**", async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname;
    let data: unknown;
    if (path.endsWith("/auth/me"))
      data = {
        id: actor,
        name: "Demo",
        email: "demo@example.test",
        timezone: "Asia/Kolkata",
      };
    else if (path.endsWith("/assistant/config"))
      data = { enabled: true, voiceEnabled: true };
    else if (path.endsWith("/config")) data = { demoMode: false };
    else if (path.endsWith("/groups")) data = groups;
    else if (path.includes("/groups/"))
      data = {
        group: groups.find((g) => path.endsWith(g.id)),
        members: [],
        expenses: [],
        settlements: [],
        audit: [],
        balances: {},
        transfers: [],
        invitations: [],
      };
    else if (path.endsWith("/latest")) data = null;
    else if (path.endsWith("/transcribe")) {
      expect(route.request().headers()["content-type"]).toBe("audio/wav");
      const wav = route.request().postDataBuffer()!;
      expect(wav.toString("ascii", 0, 4)).toBe("RIFF");
      expect(wav.readUInt32LE(24)).toBe(16000);
      expect(wav.readUInt16LE(22)).toBe(1);
      expect(wav.length).toBeGreaterThan(44);
      uploads.push(url.searchParams.get("groupId")!);
      await options.hold;
      data = { text: transcripts[uploads.length - 1] };
    } else if (path.endsWith("/conversations"))
      data = {
        id: "chat",
        groupId: groups[0].id,
        messages: [],
        status: "idle",
        version: 0,
      };
    else if (path.endsWith("/messages")) {
      const input = route.request().postDataJSON();
      turns.push(input.message);
      data = {
        id: "chat",
        groupId: input.groupId,
        version: turns.length,
        status: "pending",
        messages: turns.map((content) => ({ role: "user", content })),
        pending: {
          id: "pending-" + turns.length,
          groupName: groups[0].name,
          payer: turns.length === 1 ? "Demo" : "Rahul",
          expense: {
            description: "Shared expense",
            amount: 50000,
            date: "2026-11-19",
            category: "Other",
          },
          shares: [],
        },
      };
    } else if (path.endsWith("/decision")) decisions.push(path);
    else return route.fulfill({ status: 404, json: {} });
    return route.fulfill({ contentType: "application/json", body: JSON.stringify(data) });
  });
  await page.goto("/groups/" + groups[0].id);
  await page.getByRole("button", { name: "Ask Splitzy" }).click();
  return { turns, uploads, decisions };
}
async function record(page: Page) {
  await page.getByRole("button", { name: "Record message" }).click();
  const stop = page.getByRole("button", { name: "Stop recording" });
  await expect(stop).toBeEnabled();
  await expect(stop.locator(".recording-indicator")).toBeVisible();
  // Capture enough real synthetic audio frames for the browser codec to emit a clip.
  await page.waitForTimeout(350);
  await stop.click();
}
test("dictates once, corrects the preview, and appends to a typed draft", async ({
  page,
}) => {
  const { turns, uploads, decisions } = await setup(page);
  await record(page);
  const review = page.getByRole("region", { name: "Review expense" });
  await expect(review).toContainText("Paid by Demo");
  await record(page);
  await expect(review).toContainText("Paid by Rahul");
  await page.getByLabel("Your message").fill("And");
  await record(page);
  await expect(page.getByLabel("Your message")).toHaveValue("And for lunch");
  expect(turns).toEqual(["split 500 equally", "actually Rahul paid"]);
  expect(uploads).toEqual(Array(3).fill(groups[0].id));
  expect(decisions).toHaveLength(0);
});
test("cancel and a late response after changing groups never submit", async ({
  page,
}) => {
  let resume!: () => void;
  const hold = new Promise<void>((resolve) => {
    resume = resolve;
  });
  const { turns, uploads } = await setup(page, { hold });
  await page.getByRole("button", { name: "Record message" }).click();
  await expect(
    page.getByRole("button", { name: "Stop recording" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Cancel voice" }).click();
  expect(uploads).toHaveLength(0);
  await record(page);
  await expect.poll(() => uploads.length).toBe(1);
  await expect(page.locator(".recording-indicator")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.goto("/groups/" + groups[1].id);
  await page.getByRole("button", { name: "Ask Splitzy" }).click();
  resume();
  await expect(page.getByLabel("Your message")).toBeEnabled();
  await expect(page.getByLabel("Your message")).toHaveValue("");
  expect(turns).toHaveLength(0);
});
test("microphone denial leaves the composer available", async ({ page }) => {
  const { turns, uploads } = await setup(page, { deny: true });
  await page.getByRole("button", { name: "Record message" }).click();
  await expect(page.getByRole("alert")).toContainText(
    "Microphone access was denied",
  );
  await expect(page.getByLabel("Your message")).toBeEnabled();
  expect(uploads).toHaveLength(0);
  expect(turns).toHaveLength(0);
});
