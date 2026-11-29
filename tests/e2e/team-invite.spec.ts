import { expect, test } from "@playwright/test";
import type { Route } from "@playwright/test";

test.beforeEach(async ({ page }) => {
  // These component fixtures use mock endpoints and cannot run against the real app.
  test.skip(
    process.env.E2E_MOCK !== "1",
    "Uses isolated mock actions; real database boundaries are tested separately."
  );
  await page.route("**/*", (route) =>
    new URL(route.request().url()).origin === "http://127.0.0.1:3100"
      ? route.continue()
      : route.abort("blockedbyclient")
  );
});

for (const account of ["signed-out", "guest", "ready", "already-member"]) {
  test(`${account} requires an explicit action and does not auto-join`, async ({
    page,
  }) => {
    let joins = 0;
    await page.route("**/mock/join-team", (route) => {
      joins++;
      return route.fulfill({ json: { teamId: "team", alreadyMember: false } });
    });
    await page.goto(`/board/mock?review=team-invite&account=${account}`);
    await expect(
      page.getByRole("heading", { name: "Join Product" })
    ).toBeVisible();
    if (account === "signed-out") {
      const href = await page
        .getByRole("link", { name: "Sign in or create an account" })
        .getAttribute("href");
      expect(
        new URL(href!, "https://board.example.invalid").searchParams.get("next")
      ).toBe(`/team/invite/${"p".repeat(24)}`);
    } else if (account === "guest") {
      await page
        .getByRole("button", { name: "Upgrade account", exact: true })
        .click();
      await expect(
        page.getByRole("dialog", { name: "Upgrade Your Account" })
      ).toBeVisible();
    } else if (account === "already-member") {
      await expect(
        page.getByRole("link", { name: "Open team" })
      ).toHaveAttribute("href", "/team/team");
    } else
      await expect(
        page.getByRole("button", { name: "Join team", exact: true })
      ).toBeEnabled();
    expect(joins).toBe(0);
  });
}

test("announces pending Join, prevents repeat submission, and opens the team", async ({
  page,
}) => {
  const held = Promise.withResolvers<Route>();
  let joins = 0;
  await page.route("**/mock/join-team", (route) => {
    joins++;
    held.resolve(route);
  });
  await page.goto("/board/mock?review=team-invite");
  const join = page.getByRole("button", { name: "Join team", exact: true });
  await join.click();
  const request = await held.promise;
  await expect(join).toBeDisabled();
  await expect(page.getByRole("status")).toHaveText("Joining team...");
  await page.keyboard.press("Enter");
  expect(joins).toBe(1);
  await request.fulfill({ json: { teamId: "team", alreadyMember: false } });
  await expect(page).toHaveURL(/\/team\/team$/);
  await expect(page.getByRole("status")).toHaveText(
    "Team joined. Opening team..."
  );
});

test("keeps a revoked-link failure visible and permits retry", async ({
  page,
}) => {
  let joins = 0;
  await page.route("**/mock/join-team", (route) =>
    ++joins === 1
      ? route.fulfill({ status: 410 })
      : route.fulfill({ json: { teamId: "team", alreadyMember: true } })
  );
  await page.goto("/board/mock?review=team-invite");
  const join = page.getByRole("button", { name: "Join team", exact: true });
  await join.click();
  await expect(page.getByRole("alert")).toHaveText(
    "The invitation link is invalid or expired. Ask a Team Owner for a new link."
  );
  await expect(join).toBeEnabled();
  await join.click();
  await expect(page).toHaveURL(/\/team\/team$/);
  await expect(page.getByRole("status")).toHaveText(
    "You are already a member. Opening team..."
  );
  expect(joins).toBe(2);
});

test("an invalid preview offers no Join action", async ({ page }) => {
  await page.goto("/board/mock?review=team-invite&invalid");
  await expect(
    page.getByText(/invitation link is invalid or expired/)
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Join team", exact: true })
  ).toHaveCount(0);
});

for (const step of ["email", "code"]) {
  for (const dismissal of ["Escape", "Close"]) {
    test(`returns focus to Upgrade account after ${dismissal} in the ${step} step`, async ({
      page,
    }) => {
      await page.goto("/board/mock?review=team-invite&account=guest");
      const opener = page.getByRole("button", {
        name: "Upgrade account",
        exact: true,
      });
      await opener.click();
      const dialog = page.getByRole("dialog");
      await expect(dialog).toBeVisible();
      if (step === "code") {
        await dialog.getByLabel("Email Address").fill("member@example.invalid");
        await dialog
          .getByRole("button", { name: "Send Verification Code" })
          .click();
        await expect(
          dialog.getByRole("heading", { name: "Verify Your Email" })
        ).toBeVisible();
      }
      if (dismissal === "Escape") await page.keyboard.press("Escape");
      else
        await dialog
          .getByRole("button", { name: "Close", exact: true })
          .click();
      await expect(dialog).toBeHidden();
      await expect(opener).toBeFocused();
    });
  }
}
