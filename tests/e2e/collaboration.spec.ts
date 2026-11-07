import { test, expect } from "@playwright/test";

test("two people join, share a multi-part expense and record a payment", async ({
  page,
  browser,
}) => {
  const stamp = Date.now() + "-" + test.info().project.name;
  await page.goto("/register");
  await page.getByLabel("Your name").fill("Trip Owner");
  await page
    .getByLabel("Email address")
    .fill("owner-" + stamp + "@example.test");
  await page.getByLabel("Password", { exact: true }).fill("CorrectHorse123!");
  await page
    .getByRole("button", { name: "Create account", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Create a group", exact: true })
    .click();
  await page.getByLabel("Group name").fill("Shared trip " + stamp);
  await page.getByRole("button", { name: "Create group", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Shared trip " + stamp }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Invite members", exact: true })
    .click();
  await page.getByRole("button", { name: "Create invitation link" }).click();
  const invitation = await page
    .getByLabel("Invitation link", { exact: true })
    .inputValue();
  await page.getByRole("button", { name: "Close dialog" }).click();
  const friendContext = await browser.newContext({
    baseURL: "http://localhost:3100",
  });
  const friend = await friendContext.newPage();
  await friend.goto(invitation);
  await friend
    .getByRole("button", { name: "Create an account", exact: true })
    .click();
  await friend.getByLabel("Your name").fill("Trip Friend");
  await friend
    .getByLabel("Email address")
    .fill("friend-" + stamp + "@example.test");
  await friend.getByLabel("Password", { exact: true }).fill("CorrectHorse123!");
  await friend
    .getByRole("button", { name: "Create account", exact: true })
    .click();
  await friend.getByRole("button", { name: "Accept invitation" }).click();
  await expect(
    friend.getByRole("heading", { name: "Shared trip " + stamp }),
  ).toBeVisible();
  await page.reload();
  await page.getByRole("button", { name: "Add expense", exact: true }).click();
  await page.getByLabel("What was it for?").fill("Food and drinks");
  await page.getByLabel("Amount (₹)", { exact: true }).fill("300");
  await page.getByRole("button", { name: "Add a separate split" }).click();
  await page.getByLabel("Part 1 name").fill("Food");
  await page.getByLabel("Part 1 amount").fill("200");
  await page.getByLabel("Part 2 name").fill("Drinks");
  await page.getByLabel("Part 2 amount").fill("100");
  const secondPart = page.locator(".split-part").nth(1);
  await secondPart.getByLabel("Trip Friend", { exact: true }).uncheck();
  await expect(page.getByText("Shares add up")).toBeVisible();
  await page
    .getByRole("button", { name: "Add expense", exact: true })
    .last()
    .click();
  await expect(
    page.getByRole("button", {
      name: "Food and drinks Food · 2 split parts",
      exact: true,
    }),
  ).toBeVisible();
  await friend.reload();
  await friend
    .getByRole("button", { name: "Record a payment", exact: true })
    .click();
  await expect(friend.getByLabel("Amount (₹)", { exact: true })).toHaveValue(
    "100.00",
  );
  await friend.getByLabel("Note", { exact: false }).fill("Sent via UPI");
  await friend
    .getByRole("button", { name: "Record payment", exact: true })
    .click();
  await expect(friend.getByText("All square.", { exact: true })).toBeVisible();
  await friend.getByRole("button", { name: "Balances", exact: true }).click();
  await expect(
    friend.getByText("Sent via UPI", { exact: false }),
  ).toBeVisible();
  await page.reload();
  await expect(page.getByText("All square.", { exact: true })).toBeVisible();
  await page
    .getByRole("button", {
      name: "Food and drinks Food · 2 split parts",
      exact: true,
    })
    .click();
  await page
    .getByRole("button", { name: "Reverse expense", exact: true })
    .click();
  await expect(
    page.getByRole("button", {
      name: "Food and drinks Food · 2 split parts · Reversed",
      exact: true,
    }),
  ).toBeVisible();
  await page
    .getByRole("button", {
      name: "Food and drinks Food · 2 split parts · Reversed",
      exact: true,
    })
    .click();
  await page
    .getByRole("button", { name: "Restore expense", exact: true })
    .click();
  await expect(page.getByText("All square.", { exact: true })).toBeVisible();
  await friendContext.close();
});
