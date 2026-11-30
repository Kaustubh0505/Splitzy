import { test, expect } from "@playwright/test";
test("registered group workflow, keyboard dialog and split preview", async ({
  page,
}) => {
  await page.goto("/register");
  const unique = Date.now() + "-" + test.info().project.name;
  await page.getByLabel("Your name").fill("Test Explorer");
  await page.getByLabel("Email address").fill(unique + "@example.test");
  await page.getByLabel("Password", { exact: true }).fill("CorrectHorse123!");
  await page
    .getByRole("button", { name: "Create account", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Good things, shared." }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Create a group", exact: true })
    .click();
  await page.getByLabel("Group name").fill("Weekend " + unique);
  await page.getByRole("button", { name: "Create group", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Weekend " + unique }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Add expense", exact: true }).click();
  await expect(page.getByLabel("What was it for?")).toBeFocused();
  await page.getByLabel("What was it for?").fill("Dinner");
  await page.getByLabel("Amount (₹)", { exact: true }).fill("100.01");
  await expect(page.getByText("Shares add up")).toBeVisible();
  const save = page
    .getByRole("dialog")
    .getByRole("button", { name: "Add expense", exact: true });
  await page.route(
    "**/api/v1/groups/*/expenses",
    (route) =>
      route.fulfill({
        status: 503,
        json: { error: { message: "Try saving again." } },
      }),
    { times: 1 },
  );
  await save.click();
  await expect(page.getByRole("alert")).toHaveText("Try saving again.");
  await expect(page.getByLabel("What was it for?")).toHaveValue("Dinner");
  await expect(page.locator(".expense-saved-check")).toHaveCount(0);
  await save.click();
  await expect(page.locator(".expense-saved-check")).toBeVisible();
  await expect(page.locator(".toast")).toContainText("₹100.01");
  await expect(
    page.getByRole("button", { name: "Dinner Food", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Dinner Food", exact: true }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await expect(page.getByText("Revision 1.", { exact: false })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).not.toBeVisible();
  await page.getByRole("button", { name: "Balances", exact: true }).click();
  await expect(page.getByText("All square", { exact: true })).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});
test("demo ledger renders at the target viewport and honors reduced motion", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  if (process.env.QA_CAPTURE && test.info().project.name === "desktop") {
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({
      path: ".impeccable/review/auth-desktop.png",
      fullPage: true,
    });
  }
  await expect(page.locator(".auth-main .brand-symbol svg").first()).toHaveCSS(
    "animation-name",
    "none",
  );
  await page.getByRole("button", { name: "Explore the demo" }).click();
  await expect(
    page.getByRole("heading", { name: "Goa getaway", exact: true }),
  ).toBeVisible();
  await expect(page.getByText("Demo data").first()).toBeVisible();
  await expect(page.getByText("Seafood dinner", { exact: true })).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page.getByRole("button", { name: "Add expense", exact: true }).click();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).not.toBeVisible();
  if (process.env.QA_CAPTURE) {
    await page.evaluate(() => document.fonts.ready);
    const desktop = test.info().project.name === "desktop";
    if (desktop) {
      await page.setViewportSize({ width: 1487, height: 1058 });
      await page.screenshot({
        path: ".impeccable/review/hero-repro.png",
        fullPage: true,
      });
      await page.setViewportSize({ width: 1440, height: 1000 });
      await page.screenshot({
        path: ".impeccable/review/desktop.png",
        fullPage: true,
      });
    } else {
      for (const [name, width, height] of [
        ["mobile", 390, 844],
        ["narrow", 320, 800],
        ["user-505", 505, 778],
        ["tablet", 768, 1024],
      ] as const) {
        await page.setViewportSize({ width, height });
        expect(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth,
          ),
        ).toBe(true);
        await page.screenshot({
          path: ".impeccable/review/" + name + ".png",
          fullPage: true,
        });
      }
      await page.setViewportSize({ width: 390, height: 844 });
      await page.getByRole("button", { name: "Open navigation" }).click();
      await expect(
        page
          .locator(".sidebar")
          .getByRole("button", { name: "Close navigation" }),
      ).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(
        page.getByRole("button", { name: "Open navigation" }),
      ).toBeFocused();
    }
    await page
      .getByRole("button", { name: "Add expense", exact: true })
      .click();
    await page.getByLabel("What was it for?").fill("Dinner by the sea");
    await page.getByLabel("Amount (₹)", { exact: true }).fill("3600");
    await expect(page.getByText("Shares add up")).toBeVisible();
    await page.screenshot({
      path:
        ".impeccable/review/expense-" +
        (desktop ? "desktop" : "mobile") +
        ".png",
      fullPage: true,
    });
    await page.keyboard.press("Escape");
  }
});

test("normal mode keeps demo login out of the sign-in screen", async ({
  page,
}) => {
  await page.route("**/api/v1/config", (route) =>
    route.fulfill({ json: { demoMode: false } }),
  );
  await page.goto("/login");
  await expect(
    page.getByRole("heading", { name: "Welcome back." }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Explore the demo" }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Sign in", exact: true }),
  ).toBeVisible();
});
