import { test, expect, type Page } from "@playwright/test";
const user = {
  id: "000000000000000000000001",
  name: "OAuth Test Member",
  email: "oauth-test@example.test",
  timezone: "Asia/Kolkata",
};
const authorizationUrl =
  "https://accounts.google.com/o/oauth2/v2/auth?client_id=test-client.apps.googleusercontent.com&state=mock-state";
async function mockApp(
  page: Page,
  options: {
    signedIn?: boolean;
    enabled?: boolean;
    google?: boolean;
    password?: boolean;
    linkError?: boolean;
  } = {},
) {
  const submissions: { path: string; body: any }[] = [];
  await page.route("**/api/v1/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/v1/config")
      return route.fulfill({
        json: { demoMode: false, googleAuthEnabled: options.enabled !== false },
      });
    if (path === "/api/v1/auth/me")
      return route.fulfill(
        options.signedIn
          ? { json: user }
          : { status: 401, json: { error: { message: "Please sign in." } } },
      );
    if (path === "/api/v1/auth/refresh")
      return route.fulfill({
        status: 401,
        json: { error: { message: "Please sign in." } },
      });
    if (path === "/api/v1/mcp/tokens") return route.fulfill({ json: [] });
    if (path === "/api/v1/groups") return route.fulfill({ json: [] });
    if (path === "/api/v1/auth/providers")
      return route.fulfill({
        json: {
          password: options.password !== false,
          google: options.google === true,
        },
      });
    if (
      path === "/api/v1/auth/google/start" ||
      path === "/api/v1/auth/google/link"
    ) {
      submissions.push({ path, body: route.request().postDataJSON() });
      if (path.endsWith("/link") && options.linkError)
        return route.fulfill({
          status: 401,
          json: {
            error: {
              message:
                "Confirm your existing Splitzy password to connect Google.",
            },
          },
        });
      return route.fulfill({ json: { authorizationUrl } });
    }
    // No unexpected API request is allowed to reach Atlas or the running backend.
    return route.fulfill({
      status: 403,
      json: {
        error: { message: "Unexpected API request in isolated UI test." },
      },
    });
  });
  await page.route("https://accounts.google.com/o/oauth2/v2/auth**", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: '<!doctype html><html lang="en"><title>Mock Google</title><body><h1>Mock Google authorization</h1></body></html>',
    }),
  );
  return submissions;
}
async function openAccount(page: Page) {
  const mobile = page.getByRole("button", { name: "Open navigation" });
  if (await mobile.isVisible()) await mobile.click();
  await page
    .getByRole("button", { name: "Account settings", exact: true })
    .click();
  await expect(page.getByRole("dialog")).toBeVisible();
}
test("Google sign-in is available on login and registration only when configured", async ({
  page,
}) => {
  await mockApp(page);
  for (const path of ["/login", "/register"]) {
    await page.goto(path);
    await expect(
      page.getByRole("button", { name: "Continue with Google" }),
    ).toBeVisible();
    await expect(page.getByLabel("Email address")).toBeVisible();
  }
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  if (process.env.QA_CAPTURE)
    await page.screenshot({
      path:
        ".impeccable/review/google-auth-" + test.info().project.name + ".png",
      fullPage: true,
    });
  await page.unroute("**/api/v1/**");
  await mockApp(page, { enabled: false });
  await page.goto("/login");
  await expect(
    page.getByRole("heading", { name: "Welcome back." }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Continue with Google" }),
  ).toHaveCount(0);
});
test("Google sign-in navigates in the same window and preserves an invitation", async ({
  page,
}) => {
  const submissions = await mockApp(page);
  const token = "a".repeat(64);
  await page.goto("/join?token=" + token);
  await page.getByRole("button", { name: "Continue with Google" }).click();
  await expect(
    page.getByRole("heading", { name: "Mock Google authorization" }),
  ).toBeVisible();
  expect(submissions).toEqual([
    {
      path: "/api/v1/auth/google/start",
      body: { returnTo: "/join?token=" + token, entryPath: "/login" },
    },
  ]);
});
test("callback errors are actionable and removed from the address bar", async ({
  page,
}) => {
  await mockApp(page);
  await page.goto("/login?oauth=google_account_exists");
  await expect(
    page.locator("main [role=alert], [role=dialog] [role=alert]"),
  ).toContainText("Sign in with your Splitzy password");
  await expect(page).not.toHaveURL(/oauth=/);
  await page.goto("/login?oauth=google_cancelled");
  await expect(
    page.locator("main [role=alert], [role=dialog] [role=alert]"),
  ).toContainText("cancelled");
  await page.goto("/login?oauth=__proto__");
  await expect(
    page.getByRole("heading", { name: "Welcome back." }),
  ).toBeVisible();
  await expect(
    page.locator("main [role=alert], [role=dialog] [role=alert]"),
  ).toHaveCount(0);
});
test("Account settings requires password confirmation and surfaces linking errors", async ({
  page,
}) => {
  const submissions = await mockApp(page, { signedIn: true, linkError: true });
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "Good things, shared." }),
  ).toBeVisible();
  await openAccount(page);
  await expect(
    page.getByRole("button", { name: "Connect Google", exact: true }),
  ).toBeDisabled();
  await page
    .getByLabel("Confirm your Splitzy password")
    .fill("TestPassword123!");
  await page
    .getByRole("button", { name: "Connect Google", exact: true })
    .click();
  await expect(
    page.locator("main [role=alert], [role=dialog] [role=alert]"),
  ).toContainText("Confirm your existing");
  await expect(page.getByLabel("Confirm your Splitzy password")).toHaveValue(
    "",
  );
  expect(submissions[0]).toEqual({
    path: "/api/v1/auth/google/link",
    body: { returnTo: "/", password: "TestPassword123!" },
  });
  if (process.env.QA_CAPTURE)
    await page.screenshot({
      path:
        ".impeccable/review/google-account-" +
        test.info().project.name +
        ".png",
      fullPage: false,
    });
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).not.toBeVisible();
  const mobile = page.getByRole("button", { name: "Open navigation" });
  if (await mobile.isVisible()) await expect(mobile).toBeFocused();
  else
    await expect(
      page.getByRole("button", { name: "Account settings", exact: true }),
    ).toBeFocused();
});
test("linking success shows the connected provider without offering unlinking", async ({
  page,
}) => {
  await mockApp(page, { signedIn: true, google: true, password: false });
  await page.goto("/?oauth=google_linked");
  await expect(page.getByRole("dialog")).toBeVisible();
  await expect(
    page.getByText("Connected to this Splitzy account."),
  ).toBeVisible();
  await expect(
    page.getByText("This account uses Google sign-in."),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Connect Google", exact: true }),
  ).toHaveCount(0);
  await expect(page.getByLabel("Confirm your Splitzy password")).toHaveCount(0);
  await expect(
    page.getByText(
      "Google connected. Your account and expenses stay together.",
    ),
  ).toBeVisible();
});
test("Account settings starts a Google redirect after password confirmation", async ({
  page,
}) => {
  const submissions = await mockApp(page, { signedIn: true });
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "Good things, shared." }),
  ).toBeVisible();
  await openAccount(page);
  await page
    .getByLabel("Confirm your Splitzy password")
    .fill("TestPassword123!");
  await page
    .getByRole("button", { name: "Connect Google", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Mock Google authorization" }),
  ).toBeVisible();
  expect(submissions[0].path).toBe("/api/v1/auth/google/link");
});

test("Google sign-in supports keyboard use and reduced motion at narrow and tablet widths", async ({
  page,
}) => {
  await mockApp(page);
  await page.emulateMedia({ reducedMotion: "reduce" });
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  for (const width of [320, 768]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/login");
    const button = page.getByRole("button", { name: "Continue with Google" });
    await expect(button).toBeVisible();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await page.getByRole("link", { name: "Splitzy home" }).focus();
    await page.keyboard.press("Tab");
    await expect(page.getByLabel("Appearance")).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(button).toBeFocused();
  }
  await page.keyboard.press("Enter");
  await expect(
    page.getByRole("heading", { name: "Mock Google authorization" }),
  ).toBeVisible();
  expect(errors).toEqual([]);
});

test("account settings creates scoped MCP tokens once and revokes them", async ({
  page,
}) => {
  await mockApp(page, { signedIn: true });
  let issued = false,
    revoked = false;
  await page.route("**/api/v1/mcp/tokens**", async (route) => {
    const method = route.request().method();
    if (method === "POST") {
      expect(route.request().postDataJSON().scopes).toEqual(["read"]);
      issued = true;
      return route.fulfill({
        json: {
          id: "token-id",
          token: "szm_synthetic_browser_fixture",
          name: "My MCP client",
          scopes: ["read"],
          expiresAt: "2026-12-01T00:00:00Z",
        },
      });
    }
    if (method === "DELETE") {
      revoked = true;
      return route.fulfill({ json: { revoked: true } });
    }
    return route.fulfill({
      json:
        issued && !revoked
          ? [
              {
                id: "token-id",
                name: "My MCP client",
                scopes: ["read"],
                expiresAt: "2026-12-01T00:00:00Z",
              },
            ]
          : [],
    });
  });
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "Good things, shared." }),
  ).toBeVisible();
  await openAccount(page);
  await page.getByRole("button", { name: "Create MCP token" }).click();
  await expect(page.getByLabel("New MCP token")).toHaveValue(
    "szm_synthetic_browser_fixture",
  );
  await page.screenshot({
    path: ".impeccable/review/mcp-tokens-" + test.info().project.name + ".png",
  });
  await page.getByRole("button", { name: "Revoke", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Revoke", exact: true }),
  ).toHaveCount(0);
  expect(revoked).toBe(true);
});

for (const path of ["/login", "/register"]) {
  test(`matching Google email returns to the existing dashboard from ${path}`, async ({
    page,
  }) => {
    const options = { signedIn: false };
    await mockApp(page, options);
    await page.route(
      "**/api/v1/auth/google/confirm-existing",
      async (route) => {
        if (route.request().postDataJSON().password === "wrong")
          return route.fulfill({
            status: 401,
            json: { error: { message: "That Splitzy password is incorrect." } },
          });
        options.signedIn = true;
        return route.fulfill({ json: { returnTo: "/" } });
      },
    );
    await page.goto(path + "?oauth=google_confirm_existing");
    const password = page.getByLabel("Confirm your Splitzy password");
    await password.fill("wrong");
    await password.press("Enter");
    await expect(page.locator("main").getByRole("alert")).toContainText(
      "password is incorrect",
    );
    await password.fill("CorrectHorse123!");
    await password.press("Enter");
    await expect(
      page.getByRole("heading", { name: "Good things, shared." }),
    ).toBeVisible();
  });
}

test("canceling password confirmation returns to regular sign-in", async ({
  page,
}) => {
  await mockApp(page);
  await page.route("**/api/v1/auth/google/cancel-existing", (route) =>
    route.fulfill({ status: 204 }),
  );
  await page.goto("/login?oauth=google_confirm_existing");
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(page.getByLabel("Email address")).toBeVisible();
  await expect(page).not.toHaveURL(/oauth=/);
});
