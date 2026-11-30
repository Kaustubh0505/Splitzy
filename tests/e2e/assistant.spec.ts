import { readFileSync } from "node:fs";
import { test, expect } from "@playwright/test";
test("assistant previews, confirms and reloads a saved expense", async ({
  page,
}) => {
  const groupId = "000000000000000000000010";
  const group = {
    id: groupId,
    name: "Goa Trip",
    members: ["000000000000000000000001"],
    ownerId: "000000000000000000000001",
    version: 1,
    archived: false,
  };
  let c: any = null,
    confirmed = 0;
  const pending = {
    id: "proposal",
    groupName: "Goa Trip",
    payer: "Test Member",
    expense: {
      description: "Dinner",
      amount: 150000,
      date: "2026-11-08",
      category: "Food",
    },
    shares: [
      { name: "Test Member", amount: 75000 },
      { name: "Rahul", amount: 75000 },
    ],
  };
  await page.route("**/api/v1/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    const verb = route.request().method();
    let data: any;
    if (path === "/api/v1/config")
      data = { demoMode: false, googleAuthEnabled: false };
    else if (path === "/api/v1/auth/me")
      data = {
        id: "000000000000000000000001",
        name: "Test Member",
        email: "test@example.test",
        timezone: "Asia/Kolkata",
      };
    else if (path === "/api/v1/groups") data = [group];
    else if (path === `/api/v1/groups/${groupId}`)
      data = {
        group,
        members: [],
        expenses: [],
        settlements: [],
        audit: [],
        balances: {},
        transfers: [],
        invitations: [],
      };
    else if (path.endsWith("/assistant/config")) data = { enabled: true };
    else if (path.endsWith("/assistant/latest")) data = c;
    else if (path.endsWith("/assistant/conversations")) {
      c = {
        id: "conversation",
        groupId,
        messages: [],
        status: "idle",
        version: 0,
      };
      data = c;
    } else if (path.endsWith("/messages")) {
      const correction =
        route.request().postDataJSON().message === "make it 600";
      const preview = correction
        ? {
            ...pending,
            id: "revised-proposal",
            defaults: ["payer", "participants"],
            expense: { ...pending.expense, amount: 60000 },
            shares: pending.shares.map((s) => ({ ...s, amount: 30000 })),
          }
        : pending;
      c = {
        ...c,
        pending: preview,
        status: "pending",
        version: (c.version ?? 0) + 1,
        messages: [
          {
            role: "assistant",
            content: "Review this expense. Nothing has been saved yet.",
          },
        ],
      };
      data = c;
    } else if (path.endsWith("/decision")) {
      expect(verb).toBe("POST");
      expect(route.request().postDataJSON().pendingId).toBe("revised-proposal");
      confirmed++;
      c = {
        ...c,
        status: "saved",
        messages: [{ role: "assistant", content: "Expense saved." }],
      };
      data = { saved: true };
    } else if (path.endsWith("/conversations/conversation")) data = c;
    else
      return route.fulfill({
        status: 403,
        json: { error: { message: "Unexpected request blocked" } },
      });
    return route.fulfill({ json: data });
  });
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "Good things, shared." }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Ask Splitzy" })).toHaveCount(
    0,
  );
  await page.goto("/groups/" + groupId);
  await expect(
    page.getByRole("heading", { name: "Goa Trip", exact: true }),
  ).toBeVisible();
  const launcher = page.getByRole("button", { name: "Ask Splitzy" });
  await expect(
    page
      .locator(".sidebar-bottom")
      .getByRole("button", { name: "Ask Splitzy" }),
  ).toHaveCount(0);
  await expect(launcher).toBeVisible();
  const box = await launcher.boundingBox();
  expect(box?.width).toBe(56);
  expect(box?.height).toBe(56);
  const viewport = page.viewportSize()!;
  expect(viewport.width - box!.x - box!.width).toBeGreaterThanOrEqual(16);
  expect(viewport.width - box!.x - box!.width).toBeLessThanOrEqual(24);
  const nav = page.getByRole("button", { name: "Open navigation" });
  if (await nav.isVisible()) {
    await nav.click();
    await expect(launcher).toBeHidden();
    await page.keyboard.press("Escape");
    await expect(launcher).toBeVisible();
  }
  await launcher.focus();
  await launcher.press("Enter");
  await expect(page.locator(".assistant-launcher")).toBeHidden();

  await expect(
    page.getByRole("heading", { name: "Ask Splitzy · Goa Trip" }),
  ).toBeVisible();
  await page
    .getByLabel("Your message")
    .fill("I paid 1500 rupees for dinner shared with Rahul");
  await page.getByRole("button", { name: "Send message" }).click();
  await expect(
    page.getByRole("region", { name: "Review expense" }),
  ).toBeVisible();
  expect(confirmed).toBe(0);
  await expect(page.getByLabel("Your message")).toBeEnabled();
  await page.getByLabel("Your message").fill("make it 600");
  await page.keyboard.press("Tab");
  await expect(
    page.getByRole("button", { name: "Send message" }),
  ).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(
    page.getByText("Defaults applied:", { exact: false }),
  ).toBeVisible();
  await expect(
    page.getByRole("region", { name: "Review expense" }),
  ).toContainText("600");
  expect(confirmed).toBe(0);
  await page.screenshot({
    path: ".impeccable/review/assistant-" + test.info().project.name + ".png",
  });
  await page.getByRole("button", { name: "Confirm and save" }).click();
  await expect(
    page.getByRole("button", { name: "Start a new conversation" }),
  ).toBeVisible();
  expect(confirmed).toBe(1);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).not.toBeVisible();
  await expect(page.getByRole("button", { name: "Ask Splitzy" })).toBeFocused();
  await page.screenshot({
    path:
      ".impeccable/review/assistant-launcher-" +
      test.info().project.name +
      ".png",
  });
  await page.emulateMedia({ reducedMotion: "reduce" });
  for (const width of [320, 768]) {
    await page.setViewportSize({ width, height: 700 });
    await expect(launcher).toBeVisible();
    const b = await launcher.boundingBox();
    expect(b!.x + b!.width).toBeLessThanOrEqual(width - 16);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
  }
});

test("switching groups restores scoped history and ignores a delayed old response", async ({
  page,
}) => {
  const actor = "000000000000000000000001",
    a = "000000000000000000000011",
    b = "000000000000000000000012";
  const groups = [
    { id: a, name: "Alpha", members: [actor], ownerId: actor, version: 1 },
    { id: b, name: "Beta", members: [actor], ownerId: actor, version: 1 },
  ];
  let release: () => void = () => {},
    started = false;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/api/v1/**", async (route) => {
    const url = new URL(route.request().url()),
      path = url.pathname;
    let data: any;
    if (path === "/api/v1/config")
      data = { demoMode: false, googleAuthEnabled: false };
    else if (path === "/api/v1/auth/me")
      data = {
        id: actor,
        name: "Tester",
        email: "test@example.test",
        timezone: "UTC",
      };
    else if (path === "/api/v1/groups") data = groups;
    else if (path.startsWith("/api/v1/groups/"))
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
    else if (path.endsWith("/assistant/config")) data = { enabled: true };
    else if (path.endsWith("/assistant/latest")) {
      const groupId = url.searchParams.get("groupId");
      if (groupId === a) {
        started = true;
        await gate;
      }
      data = {
        id: "conversation-" + groupId,
        groupId,
        version: 0,
        status: "idle",
        messages: [
          {
            role: "assistant",
            content: groupId === a ? "Alpha history" : "Beta history",
          },
        ],
      };
    } else
      return route.fulfill({
        status: 403,
        json: { error: { message: "Unexpected request blocked" } },
      });
    try {
      await route.fulfill({ json: data });
    } catch {
      /* Old navigation may cancel an in-flight fixture request. */
    }
  });
  await page.goto("/groups/" + a);
  await expect(
    page.getByRole("heading", { name: "Alpha", exact: true }),
  ).toBeVisible();
  const nav = page.getByRole("button", { name: "Open navigation" });
  await page.getByRole("button", { name: "Ask Splitzy" }).click();
  await expect.poll(() => started).toBe(true);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Ask Splitzy" })).toBeFocused();
  if (await nav.isVisible()) await nav.click();
  await page.locator(".group-link").filter({ hasText: "Beta" }).click();
  await expect(
    page.getByRole("heading", { name: "Beta", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Ask Splitzy" }).click();
  await expect(page.getByText("Beta history", { exact: true })).toBeVisible();
  await expect(page.locator(".assistant-message[data-arrived]")).toHaveCount(0);
  release();
  await expect(
    page.getByRole("heading", { name: "Ask Splitzy · Beta" }),
  ).toBeVisible();
  await expect(page.getByText("Alpha history", { exact: true })).toHaveCount(0);
});

test("answer evidence opens same-group matching expenses and clears filters", async ({
  page,
}) => {
  const fixture = JSON.parse(
    readFileSync(
      new URL("../../scripts/evals/fixture.json", import.meta.url),
      "utf8",
    ),
  );
  const group = fixture.group,
    actor = fixture.members[0];
  let c: any = null;
  await page.route("**/api/v1/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    let data: any;
    if (path === "/api/v1/config")
      data = { demoMode: false, googleAuthEnabled: false };
    else if (path === "/api/v1/auth/me") data = actor;
    else if (path === "/api/v1/groups") data = [group];
    else if (path === `/api/v1/groups/${group.id}`)
      data = { ...fixture, transfers: [] };
    else if (path.endsWith("/assistant/config")) data = { enabled: true };
    else if (path.endsWith("/assistant/latest")) data = c;
    else if (path.endsWith("/assistant/conversations"))
      data = c = {
        id: "evidence-conversation",
        groupId: group.id,
        version: 0,
        status: "idle",
        messages: [],
      };
    else if (path.endsWith("/messages"))
      data = c = {
        ...c,
        version: 1,
        messages: [
          {
            role: "assistant",
            content: "Food total: ₹1,500 across 2 expenses.",
            evidence: [
              {
                kind: "total",
                groupId: group.id,
                query: { metric: "total", category: "Food" },
                timezone: "Asia/Kolkata",
                matchingCount: 2,
                total: 150000,
                rows: fixture.expenses.filter(
                  (e: any) => e.category === "Food" && !e.reversed,
                ),
                expenseIds: [],
                truncated: false,
              },
            ],
          },
        ],
      };
    else
      return route.fulfill({
        status: 403,
        json: { error: { message: "Unexpected request blocked" } },
      });
    return route.fulfill({ json: data });
  });
  await page.goto("/groups/" + group.id);
  await expect(
    page.getByRole("heading", { name: "Goa Trip", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Ask Splitzy" }).click();
  await page.getByLabel("Your message").fill("Food spending?");
  await page.getByRole("button", { name: "Send message" }).click();
  await page
    .getByRole("button", { name: "View matching expenses", exact: true })
    .click();
  await expect(page.getByRole("dialog")).not.toBeVisible();
  await expect(
    page.getByText("Showing matching expenses from Ask Splitzy."),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Open Dinner", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Open Cab", exact: true }),
  ).toHaveCount(0);
  await page.screenshot({
    path:
      ".impeccable/review/assistant-evidence-" +
      test.info().project.name +
      ".png",
  });
  await page.getByRole("button", { name: "Clear assistant filters" }).click();
  await expect(
    page.getByRole("button", { name: "Open Cab", exact: true }),
  ).toBeVisible();
});
