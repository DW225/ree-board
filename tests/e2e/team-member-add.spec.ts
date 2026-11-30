import { expect, test } from "@playwright/test";
import type { Route } from "@playwright/test";

test.beforeEach(async ({ page }) => {
  // These fixtures use mock endpoints and must not run against the real app.
  test.skip(process.env.E2E_MOCK !== "1", "Uses isolated mock actions.");
  await page.route("**/*", (route) =>
    new URL(route.request().url()).origin === "http://127.0.0.1:3100"
      ? route.continue()
      : route.abort("blockedbyclient")
  );
  await page.route("**/mock/search-team-users", (route) =>
    route.fulfill({
      json: [
        { id: "morgan", name: "alex_morgan", alreadyMember: false },
        { id: "jordan", name: "jordan_smith", alreadyMember: false },
        { id: "alex", name: "Alex", alreadyMember: true },
      ],
    })
  );
  await page.goto("/board/mock?review=team");
  await page.getByRole("button", { name: "Members", exact: true }).click();
});

test("selects several names with the keyboard and retains them after a failed batch", async ({
  page,
  browserName,
}) => {
  let calls = 0;
  await page.route("**/mock/add-team-members", (route) => {
    expect(route.request().postDataJSON()).toEqual({
      teamId: "team",
      userIds: ["morgan", "jordan"],
    });
    return ++calls === 1
      ? route.fulfill({ status: 500 })
      : route.fulfill({ json: { added: 2, alreadyMembers: 0 } });
  });
  const search = page.getByLabel("User name or email", { exact: true });
  await search.fill("aln");
  const morgan = page.getByRole("checkbox", {
    name: "alex_morgan",
    exact: true,
  });
  await morgan.focus();
  await page.keyboard.press("Space");
  // WebKit's default macOS setting uses Option+Tab to reach buttons.
  await page.keyboard.press(browserName === "webkit" ? "Alt+Tab" : "Tab");
  await expect(
    page.getByRole("checkbox", { name: "jordan_smith", exact: true })
  ).toBeFocused();
  await page.keyboard.press("Space");
  await expect(page.getByRole("checkbox", { name: /Alex/ })).toBeDisabled();
  await page
    .getByRole("button", { name: "Add 2 members", exact: true })
    .click();
  await expect(
    page.getByRole("alert").filter({ hasText: "Could not complete" })
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Unselect alex_morgan" })
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Add 2 members", exact: true })
    .click();
  await expect(
    page.getByRole("status").filter({ hasText: "2 members added." })
  ).toBeVisible();
  await expect(search).toBeFocused();
  await expect(page.getByRole("button", { name: /Unselect/ })).toHaveCount(0);
});

test("reviews a paste list without adding missing, ambiguous, duplicate or existing people", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  let adds = 0;
  await page.route("**/mock/resolve-team-users", (route) =>
    route.fulfill({
      json: [
        {
          identifier: "morgan@example.invalid",
          user: { id: "morgan", name: "alex_morgan", alreadyMember: false },
          ambiguous: false,
        },
        {
          identifier: "alex_morgan",
          user: { id: "morgan", name: "alex_morgan", alreadyMember: false },
          ambiguous: false,
        },
        {
          identifier: "Alex",
          user: { id: "alex", name: "Alex", alreadyMember: true },
          ambiguous: false,
        },
        { identifier: "missing", user: null, ambiguous: false },
        { identifier: "sam", user: null, ambiguous: true },
      ],
    })
  );
  await page.route("**/mock/add-team-members", (route) => {
    adds++;
    expect(route.request().postDataJSON()).toEqual({
      teamId: "team",
      userIds: ["morgan"],
    });
    return route.fulfill({ json: { added: 1, alreadyMembers: 0 } });
  });
  await page.getByText("Paste a list", { exact: true }).click();
  await page
    .getByLabel("Email addresses or exact user names")
    .fill("morgan@example.invalid, alex_morgan; Alex\nmissing\nsam");
  await page.getByRole("button", { name: "Review list" }).click();
  await expect(
    page.getByText("missing — No registered user found.", { exact: true })
  ).toBeVisible();
  await expect(
    page.getByText("sam — More than one match. Use an email address.", {
      exact: true,
    })
  ).toBeVisible();
  await expect(
    page.getByText("Alex — Already in team.", { exact: true })
  ).toBeVisible();
  expect(adds).toBe(0);
  await page.getByRole("button", { name: "Add 1 member", exact: true }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "1 member added." })
  ).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth
    )
  ).toBe(true);
});

test("ignores old search results and announces progress outside busy content", async ({
  page,
}) => {
  await page.evaluate(() => {
    globalThis.addEventListener("mock-team-search-settled", (event) => {
      const detail: unknown =
        event instanceof CustomEvent ? event.detail : null;
      if (
        detail &&
        typeof detail === "object" &&
        "query" in detail &&
        detail.query === "old"
      ) {
        document.documentElement.dataset.oldSearchConsumed = "true";
      }
    });
  });
  const held = Promise.withResolvers<Route>();
  await page.route("**/mock/search-team-users", (route) => {
    if (route.request().postDataJSON().query === "old") held.resolve(route);
    else
      return route.fulfill({
        json: [{ id: "new", name: "new_person", alreadyMember: false }],
      });
  });
  const search = page.getByLabel("User name or email", { exact: true });
  await search.fill("old");
  const old = await held.promise;
  const status = page
    .getByRole("status")
    .filter({ hasText: "Searching users..." });
  await expect(status).toBeVisible();
  expect(
    await status.evaluate((node) => node.closest('[aria-busy="true"]') === null)
  ).toBe(true);
  await search.fill("new");
  await expect(
    page.getByRole("checkbox", { name: "new_person", exact: true })
  ).toBeVisible();
  await old.fulfill({
    json: [{ id: "old", name: "old_person", alreadyMember: false }],
  });
  await expect(page.locator("html")).toHaveAttribute(
    "data-old-search-consumed",
    "true"
  );
  await expect(
    page.getByRole("checkbox", { name: "new_person", exact: true })
  ).toBeVisible();
  await expect(
    page.getByRole("checkbox", { name: "old_person", exact: true })
  ).toHaveCount(0);
  await search.fill("");
  await expect(page.getByRole("checkbox")).toHaveCount(0);
});

test("refreshes the active search after removal and preserves other selections", async ({
  page,
}) => {
  const team = {
    id: "team",
    name: "Product",
    role: "owner",
    createdAt: "2026-11-28",
    updatedAt: "2026-11-28",
  };
  const owner = {
    id: "membership",
    userId: "alex",
    username: "Alex",
    role: "owner",
  };
  const morgan = {
    id: "morgan-member",
    userId: "morgan",
    username: "alex_morgan",
    role: "member",
  };
  let members = [owner];
  await page.route("**/mock/search-team-users", (route) =>
    route.fulfill({
      json: [
        {
          id: "morgan",
          name: "alex_morgan",
          alreadyMember: members.some((member) => member.userId === "morgan"),
        },
        { id: "jordan", name: "jordan_smith", alreadyMember: false },
      ],
    })
  );
  await page.route("**/mock/team-data", (route) =>
    route.fulfill({ json: { team, members, links: [] } })
  );
  await page.route("**/mock/add-team-members", (route) => {
    members = [owner, morgan];
    return route.fulfill({ json: { added: 1, alreadyMembers: 0 } });
  });
  await page.route("**/mock/remove-team-member", (route) => {
    members = [owner];
    return route.fulfill({ json: {} });
  });
  const search = page.getByLabel("User name or email", { exact: true });
  await search.fill("morgan");
  await page
    .getByRole("checkbox", { name: "alex_morgan", exact: true })
    .check();
  await page.getByRole("button", { name: "Add 1 member", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Remove alex_morgan", exact: true })
  ).toBeVisible();
  await search.fill("or");
  await expect(
    page.getByRole("checkbox", { name: /alex_morgan/ })
  ).toBeDisabled();
  await page
    .getByRole("checkbox", { name: "jordan_smith", exact: true })
    .check();
  await page
    .getByRole("button", { name: "Remove alex_morgan", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Confirm removal", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Remove alex_morgan", exact: true })
  ).toHaveCount(0);
  await expect(search).toHaveValue("or");
  await expect(
    page.getByRole("checkbox", { name: "alex_morgan", exact: true })
  ).toBeEnabled();
  await expect(
    page.getByRole("checkbox", { name: "jordan_smith", exact: true })
  ).toBeChecked();
});

test("keeps all existing-member results reachable with normal page scrolling", async ({
  page,
}) => {
  await page.route("**/mock/search-team-users", (route) =>
    route.fulfill({
      json: Array.from({ length: 20 }, (_, index) => ({
        id: `existing-${index}`,
        name: `sample_user_${index}`,
        alreadyMember: true,
      })),
    })
  );
  const search = page.getByLabel("User name or email", { exact: true });
  await search.fill("sample");
  await expect(page.getByRole("checkbox")).toHaveCount(20);
  await search.focus();
  await page.keyboard.press("Tab");
  await expect(page.getByText("Paste a list", { exact: true })).toBeFocused();
  await expect(
    page.getByText("sample_user_19", { exact: true })
  ).toBeInViewport();
});
