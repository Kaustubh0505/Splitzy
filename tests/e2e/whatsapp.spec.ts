import { expect, test } from "@playwright/test";

test("continues a WhatsApp sign-in from another tab in the same browser", async ({
  page,
}) => {
  const token = "a".repeat(64);
  const number = "911111111111";
  const challenge = {
    code: "SZ-346A-E0C1-459E-711D",
    url: `https://wa.me/${number}`,
  };
  const user = {
    id: "000000000000000000000001",
    name: "Rahul",
    email: "",
    timezone: "Asia/Kolkata",
  };
  let approved = false;
  const context = page.context();
  await context.route("**/api/v1/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith("/config"))
      return route.fulfill({
        json: { demoMode: false, whatsappNumber: number },
      });
    if (path.endsWith("/device/start")) {
      expect(route.request().postData()).toBeNull();
      return route.fulfill({
        json: challenge,
        headers: {
          "Set-Cookie":
            "szy_test_request=true; HttpOnly; SameSite=Strict; Path=/api/v1/auth/whatsapp/device",
        },
      });
    }
    if (path.endsWith("/device/finish")) {
      const cookie = (await route.request().allHeaders()).cookie;
      return route.fulfill({
        json: cookie?.includes("szy_test_request=true")
          ? approved
            ? { user }
            : challenge
          : {},
      });
    }
    if (path.endsWith("/groups")) return route.fulfill({ json: [] });
    return route.fulfill({ status: 401, json: {} });
  });
  await page.goto("/join?token=" + token);
  await expect(
    page.getByRole("link", { name: "Join this group in WhatsApp" }),
  ).toHaveAttribute("href", `https://wa.me/${number}?text=JOIN%20${token}`);
  await page.getByRole("button", { name: "Continue with WhatsApp" }).click();
  await expect(page.getByText(challenge.code, { exact: true })).toBeVisible();
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.getByRole("button", { name: "Copy code" }).click();
  await expect(page.getByRole("button", { name: "Code copied" })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
    challenge.code,
  );
  await expect(
    page.getByRole("link", { name: "Open WhatsApp" }),
  ).toHaveAttribute("href", challenge.url);

  await page.close();
  const otherTab = await context.newPage();
  await otherTab.goto("/join?token=" + token);
  await expect(
    otherTab.getByText(challenge.code, { exact: true }),
  ).toBeVisible();
  approved = true;
  await otherTab.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(
    otherTab.getByRole("button", { name: "Accept invitation" }),
  ).toBeVisible();
});
