import { expect, test } from "@playwright/test";
import type { Route } from "@playwright/test";
import { writeFile } from "node:fs/promises";

const team = {
  id: "team",
  name: "Product",
  role: "owner",
  createdAt: "2026-11-28",
  updatedAt: "2026-11-28",
};
const members = [
  { id: "membership", userId: "alex", username: "Alex", role: "owner" },
];
const link = {
  id: "new-link",
  teamId: "team",
  createdAt: "2026-11-28",
  expiresAt: null,
  creatorName: "Alex",
};
test.beforeEach(async ({ page }) => {
  // These component fixtures use mock endpoints and cannot run against the real app.
  test.skip(process.env.E2E_MOCK !== "1", "Uses isolated mock actions.");
  await page.route("**/*", (route) =>
    new URL(route.request().url()).origin === "http://127.0.0.1:3100"
      ? route.continue()
      : route.abort("blockedbyclient")
  );
  await page.route("**/mock/team-data", (route) =>
    route.fulfill({ json: { team, members, links: [] } })
  );
});

test("replaces Product, other team, dashboard, and refreshed board lists", async ({
  page,
}) => {
  await page.goto("/board/mock?review=team");
  await page.getByRole("button", { name: "Boards", exact: true }).click();
  await page.getByRole("button", { name: "dashboard", exact: true }).click();
  await page.getByRole("textbox", { name: "Search boards" }).fill("Dashboard");
  await page.getByRole("button", { name: "Filter", exact: true }).click();
  await page.getByRole("radio", { name: "Private", exact: true }).check();
  await page.getByRole("button", { name: "Apply Filters" }).click();
  await page.getByRole("button", { name: "team", exact: true }).click();
  await expect(page.getByText("Product board", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "other", exact: true }).click();
  await expect(page.getByText("Other board", { exact: true })).toBeVisible();
  await expect(page.getByText("Product board", { exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "dashboard", exact: true }).click();
  await expect(
    page.getByRole("textbox", { name: "Search boards" })
  ).toHaveValue("Dashboard");
  await expect(
    page.getByRole("button", { name: "Remove Private filter" })
  ).toBeVisible();
  await expect(
    page.getByText("Dashboard board", { exact: true })
  ).toBeVisible();
  await expect(page.getByText("Other board", { exact: true })).toHaveCount(0);
  await page
    .getByRole("button", { name: "Refresh empty", exact: true })
    .click();
  await expect(page.getByText("Dashboard board", { exact: true })).toHaveCount(
    0
  );
  await expect(
    page.getByText("No boards yet. Create one to get started.", { exact: true })
  ).toBeVisible();
});

test("retains a failed team name, announces progress, locks repeat submit, and confirms success", async ({
  page,
}) => {
  const held = Promise.withResolvers<Route>();
  let saves = 0;
  await page.route("**/mock/rename-team", (route) => {
    saves++;
    if (saves === 1) held.resolve(route);
    else return route.fulfill({ json: {} });
  });
  await page.goto("/board/mock?review=team");
  const name = page.getByRole("textbox", { name: "Team name", exact: true });
  await name.fill("   ");
  await page.getByRole("button", { name: "Save name", exact: true }).click();
  await expect(name).toHaveAttribute("aria-invalid", "true");
  await name.fill("Design team");
  await expect(name).toHaveAttribute("aria-invalid", "false");
  await page.getByRole("button", { name: "Save name", exact: true }).click();
  const request = await held.promise;
  await expect(
    page.getByRole("button", { name: "Save name", exact: true })
  ).toBeDisabled();
  await expect(
    page.getByRole("status").filter({ hasText: "Saving team name..." })
  ).toBeVisible();
  await page.keyboard.press("Enter");
  expect(saves).toBe(1);
  await request.fulfill({
    status: 409,
    json: { error: "Could not save the team name." },
  });
  await expect(
    page
      .getByRole("alert")
      .filter({ hasText: "Could not complete the request. Please try again." })
  ).toBeVisible();
  await expect(name).toHaveValue("Design team");
  await expect(name).toHaveAttribute("aria-invalid", "false");
  await expect(name).not.toHaveAttribute(
    "aria-describedby",
    /team-settings-error/
  );
  await expect(name).toBeFocused();
  await page.getByRole("button", { name: "Save name", exact: true }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "Team name saved." })
  ).toBeVisible();
});

test("creates a team with keyboard focus return and retains a failed name", async ({
  page,
}) => {
  let calls = 0;
  await page.route("**/mock/create-team", (route) =>
    ++calls === 1
      ? route.fulfill({ status: 500 })
      : route.fulfill({ json: { id: "new-team" } })
  );
  await page.goto("/board/mock?review=team");
  const opener = page.getByRole("button", { name: "Create team", exact: true });
  await opener.click();
  const dialog = page.getByRole("dialog", { name: "Create team", exact: true });
  await expect(dialog.getByLabel("Team name", { exact: true })).toBeFocused();
  await dialog.getByLabel("Team name", { exact: true }).fill("   ");
  await dialog
    .getByRole("button", { name: "Create team", exact: true })
    .click();
  await expect(dialog.getByLabel("Team name", { exact: true })).toHaveAttribute(
    "aria-invalid",
    "true"
  );
  await dialog.getByLabel("Team name", { exact: true }).fill("New team");
  await expect(dialog.getByLabel("Team name", { exact: true })).toHaveAttribute(
    "aria-invalid",
    "false"
  );
  await dialog
    .getByRole("button", { name: "Create team", exact: true })
    .click();
  await expect(
    dialog.getByRole("alert").filter({ hasText: "Could not create team" })
  ).toContainText("Could not create team");
  await expect(dialog.getByLabel("Team name", { exact: true })).toHaveValue(
    "New team"
  );
  await expect(dialog.getByLabel("Team name", { exact: true })).toHaveAttribute(
    "aria-invalid",
    "false"
  );
  await page.keyboard.press("Escape");
  await expect(opener).toBeFocused();
  await opener.click();
  await dialog
    .getByRole("button", { name: "Create team", exact: true })
    .click();
  await expect(page).toHaveURL(/\/team\/new-team$/);
});

test("adds only an explicitly confirmed exact-email user", async ({ page }) => {
  const finds: unknown[] = [];
  const adds: unknown[] = [];
  await page.route("**/mock/find-team-user", (route) => {
    finds.push(route.request().postDataJSON());
    return route.fulfill({ json: { id: "taylor", name: "Taylor" } });
  });
  await page.route("**/mock/add-team-member", (route) => {
    adds.push(route.request().postDataJSON());
    return route.fulfill({ json: {} });
  });
  await page.goto("/board/mock?review=team");
  await page.getByRole("button", { name: "Members", exact: true }).click();
  await page
    .getByLabel("Existing user email", { exact: true })
    .fill("Taylor@example.invalid");
  await page.getByRole("button", { name: "Find user", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Add member", exact: true })
  ).toBeVisible();
  expect(finds).toEqual([{ teamId: "team", email: "Taylor@example.invalid" }]);
  expect(adds).toHaveLength(0);
  await page.getByRole("button", { name: "Add member", exact: true }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "Member added." })
  ).toBeVisible();
  expect(adds).toEqual([{ teamId: "team", userId: "taylor" }]);
});

test("shows last-owner errors and returns focus after member confirmation closes", async ({
  page,
}) => {
  await page.route("**/mock/team-member-role", (route) =>
    route.fulfill({
      status: 409,
      json: { error: "The team must have at least one owner." },
    })
  );
  await page.route("**/mock/remove-team-member", (route) =>
    route.fulfill({
      status: 409,
      json: { error: "The team must have at least one owner." },
    })
  );
  await page.goto("/board/mock?review=team");
  await page.getByRole("button", { name: "Members", exact: true }).click();
  await page.getByRole("combobox", { name: "Role for Alex" }).click();
  await page.getByRole("option", { name: "Member", exact: true }).click();
  await expect(
    page.getByRole("alert").filter({ hasText: "at least one owner" })
  ).toBeVisible();
  await expect(page.getByLabel("Existing user email")).not.toHaveAttribute(
    "aria-describedby",
    /team-members-error/
  );
  await expect(page.getByLabel("Existing user email")).not.toHaveAttribute(
    "aria-invalid",
    "true"
  );
  const opener = page.getByRole("button", { name: "Remove Alex", exact: true });
  await opener.click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("keeps any direct board access");
  await expect(dialog).toContainText("rejoin with a valid invitation link");
  await dialog.getByRole("button", { name: "Confirm removal" }).click();
  await expect(dialog.getByRole("alert")).toHaveText(
    "The team must have at least one owner."
  );
  await page.keyboard.press("Escape");
  await expect(opener).toBeFocused();
});

test("keeps members read-only, and exposes Teams in the narrow menu", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/board/mock?review=team&member");
  await expect(page.getByRole("button", { name: "Save name" })).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Create invitation link" })
  ).toHaveCount(0);
  await page.getByRole("button", { name: "Members", exact: true }).click();
  await expect(
    page.getByRole("combobox", { name: "Role for Alex" })
  ).toHaveCount(0);
  await expect(page.getByLabel("Existing user email")).toHaveCount(0);
  await page.getByRole("button", { name: "Open menu" }).click();
  await expect(
    page.getByRole("dialog").getByRole("link", { name: "Teams", exact: true })
  ).toHaveAttribute("href", "/team");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Boards", exact: true }).click();
  await expect(
    page.getByRole("button", { name: /Create new board/ })
  ).toHaveCount(0);
});

test("creates a link once, copies only the fresh URL, and revokes metadata after reload", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const held = Promise.withResolvers<Route>();
  let calls = 0;
  await page.route("**/mock/create-team-link", (route) => {
    calls++;
    held.resolve(route);
  });
  await page.route("**/mock/team-data", (route) =>
    route.fulfill({ json: { team, members, links: [link] } })
  );
  await page.route("**/mock/revoke-team-link", (route) =>
    route.fulfill({ json: {} })
  );
  await page.goto("/board/mock?review=team");
  await page.getByRole("combobox", { name: "Expires after" }).click();
  await page.getByRole("option", { name: "Never", exact: true }).click();
  await page
    .getByRole("button", { name: "Create invitation link", exact: true })
    .click();
  const request = await held.promise;
  expect(request.request().postDataJSON()).toEqual({
    teamId: "team",
    expirationHours: 0,
  });
  await expect(
    page.getByRole("button", { name: "Create invitation link", exact: true })
  ).toBeDisabled();
  await page.keyboard.press("Enter");
  expect(calls).toBe(1);
  await request.fulfill({
    json: { link, url: "http://127.0.0.1:3100/mock/disposable-share" },
  });
  await expect(
    page.getByText("This full link is available only now.", { exact: false })
  ).toBeVisible();
  await page.getByRole("button", { name: "Copy new link" }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "Invitation link copied." })
  ).toBeVisible();
  expect(
    await page
      .evaluate(() => navigator.clipboard.readText())
      .then((value) => value.endsWith("/mock/disposable-share"))
  ).toBe(true);
  await page.reload();
  await expect(
    page.getByLabel("New invitation link", { exact: true })
  ).toHaveCount(0);
  await page.goto("/board/mock?review=team&link");
  await page
    .getByRole("button", { name: "Revoke link created by Alex" })
    .click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Confirm revoke" }).click();
  await expect(
    page.getByRole("heading", { name: "Invitation links", exact: true })
  ).toBeFocused();
  await expect(
    page.getByRole("status").filter({ hasText: "Invitation link revoked." })
  ).toBeVisible();
});

test("preselects the current team in the actual create-board component", async ({
  page,
}) => {
  await page.route("**/mock/owned-teams", (route) =>
    route.fulfill({ json: [team, { ...team, id: "other", name: "Other" }] })
  );
  await page.goto("/board/mock?review=team");
  await page.getByRole("button", { name: "Boards", exact: true }).click();
  await page.getByRole("button", { name: /Create new board/ }).click();
  const dialog = page.getByRole("dialog");
  await expect(
    dialog.getByRole("radio", { name: "Team", exact: true })
  ).toBeChecked();
  await expect(
    dialog.getByRole("combobox", { name: "Team", exact: true })
  ).toContainText("Product");
});

for (const width of [1280, 390])
  test(`long names fit at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/board/mock?review=team&long");
    await page.getByRole("button", { name: "Members", exact: true }).click();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth
      )
    ).toBe(true);
    await page.screenshot({
      path: `.superpowers/sdd/2026-11-28-team-feature/task-7-${width}.png`,
      fullPage: true,
    });
  });

test("keeps failed member input and explains the last-owner leave guard", async ({
  page,
}) => {
  let finds = 0;
  let adds = 0;
  await page.route("**/mock/find-team-user", (route) =>
    route.fulfill({
      json: ++finds === 1 ? null : { id: "taylor", name: "Taylor" },
    })
  );
  await page.route("**/mock/add-team-member", (route) =>
    ++adds === 1
      ? route.fulfill({ status: 409, json: { error: "Member add failed." } })
      : route.fulfill({ json: {} })
  );
  await page.route("**/mock/leave-team", (route) =>
    route.fulfill({
      status: 409,
      json: { error: "The team must have at least one owner." },
    })
  );
  await page.goto("/board/mock?review=team");
  await page.getByRole("button", { name: "Members", exact: true }).click();
  const email = page.getByLabel("Existing user email");
  await email.fill("taylor@example.invalid");
  await page.getByRole("button", { name: "Find user" }).click();
  await expect(
    page.getByRole("alert").filter({ hasText: "No registered user" })
  ).toBeVisible();
  await expect(email).toHaveValue("taylor@example.invalid");
  await page.getByRole("button", { name: "Find user" }).click();
  await page.getByRole("button", { name: "Add member" }).click();
  await expect(
    page
      .getByRole("alert")
      .filter({ hasText: "Could not complete the request. Please try again." })
  ).toBeVisible();
  await expect(email).toHaveValue("taylor@example.invalid");
  await page.getByRole("button", { name: "Add member" }).click();
  await expect(email).toHaveValue("");
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  const opener = page.getByRole("button", { name: "Leave team", exact: true });
  await opener.click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("keep any direct board access");
  await dialog.getByRole("button", { name: "Confirm leave" }).click();
  await expect(dialog.getByRole("alert")).toContainText("at least one owner");
  await page.keyboard.press("Escape");
  await expect(opener).toBeFocused();
  await expect(page.getByLabel("Team name", { exact: true })).toHaveAttribute(
    "aria-invalid",
    "false"
  );
  await expect(
    page.getByLabel("Team name", { exact: true })
  ).not.toHaveAttribute("aria-describedby", /team-settings-error/);
});

test("reports failed link creation and failed revocation without losing retry controls", async ({
  page,
}) => {
  await page.route("**/mock/create-team-link", (route) =>
    route.fulfill({ status: 500, json: { error: "Create failed" } })
  );
  await page.route("**/mock/revoke-team-link", (route) =>
    route.fulfill({ status: 500, json: { error: "Revoke failed" } })
  );
  await page.goto("/board/mock?review=team&link");
  await page
    .getByRole("button", { name: "Create invitation link", exact: true })
    .click();
  await expect(
    page
      .getByRole("alert")
      .filter({ hasText: "Could not complete the request" })
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Create invitation link", exact: true })
  ).toBeEnabled();
  const opener = page.getByRole("button", {
    name: "Revoke link created by Alex",
  });
  await opener.click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Confirm revoke" }).click();
  await expect(dialog.getByRole("alert")).toHaveText(
    "Could not complete the request. Please try again."
  );
  await expect(
    dialog.getByRole("button", { name: "Confirm revoke" })
  ).toBeEnabled();
  await page.keyboard.press("Escape");
  await expect(opener).toBeFocused();
});

for (const width of [1280, 390])
  test(`settings and confirmation screenshots at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/board/mock?review=team&link");
    await page.screenshot({
      path: `.superpowers/sdd/2026-11-28-team-feature/task-7-settings-${width}.png`,
      fullPage: true,
    });
    await page.getByRole("button", { name: "Leave team", exact: true }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await expect(dialog).toHaveCSS("opacity", "1");
    await page.screenshot({
      path: `.superpowers/sdd/2026-11-28-team-feature/task-7-confirm-${width}.png`,
      fullPage: true,
      animations: "disabled",
    });
  });

test("opens Teams after an owner removes their own membership", async ({
  page,
}) => {
  await page.route("**/mock/remove-team-member", (route) =>
    route.fulfill({ json: {} })
  );
  await page.goto("/board/mock?review=team&second-owner");
  await page.getByRole("button", { name: "Members", exact: true }).click();
  await page.getByRole("button", { name: "Remove Alex", exact: true }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Confirm removal" })
    .click();
  await expect(page).toHaveURL(/\/team$/);
});

test("keeps surviving board focus and an unsaved edit during same-scope refresh", async ({
  page,
}) => {
  await page.route("**/mock/owned-teams", (route) =>
    route.fulfill({ json: [team] })
  );
  await page.goto("/board/mock?review=team");
  await page.getByRole("button", { name: "Boards", exact: true }).click();
  const action = page.getByRole("button", {
    name: "Board actions",
    exact: true,
  });
  const refresh = await page
    .getByRole("button", { name: "Refresh same", exact: true })
    .elementHandle();
  const status = await page
    .getByRole("status", { name: "Board list status" })
    .elementHandle();
  await action.focus();
  await refresh?.evaluate((element) => {
    if (element instanceof HTMLButtonElement) element.click();
  });
  await expect(action).toBeFocused();
  await action.click();
  await page.getByRole("menuitem", { name: "Edit", exact: true }).click();
  const dialog = page.getByRole("dialog");
  const name = dialog.locator("#edit-board-name");
  await name.fill("Unsaved review draft");
  await refresh?.evaluate((element) => {
    if (element instanceof HTMLButtonElement) element.click();
  });
  await expect(dialog).toBeVisible();
  await expect(name).toHaveValue("Unsaved review draft");
  await expect(name).toBeFocused();
  expect(await status?.evaluate((element) => element.isConnected)).toBe(true);
});

for (const kind of ["create", "lookup", "link"] as const)
  test(`announces ${kind} progress outside a busy ancestor`, async ({
    page,
  }) => {
    const held = Promise.withResolvers<Route>();
    const endpoint =
      kind === "create"
        ? "create-team"
        : kind === "lookup"
          ? "find-team-user"
          : "create-team-link";
    await page.route(`**/mock/${endpoint}`, (route) => {
      held.resolve(route);
    });
    await page.goto("/board/mock?review=team");
    if (kind === "create") {
      await page
        .getByRole("button", { name: "Create team", exact: true })
        .click();
      const dialog = page.getByRole("dialog");
      await dialog.getByLabel("Team name").fill("New team");
      await dialog
        .getByRole("button", { name: "Create team", exact: true })
        .click();
    } else if (kind === "lookup") {
      await page.getByRole("button", { name: "Members", exact: true }).click();
      await page
        .getByLabel("Existing user email")
        .fill("taylor@example.invalid");
      await page.getByRole("button", { name: "Find user" }).click();
    } else
      await page
        .getByRole("button", { name: "Create invitation link", exact: true })
        .click();
    const request = await held.promise;
    const status = page.getByRole("status").filter({
      hasText:
        kind === "create"
          ? "Creating team..."
          : kind === "lookup"
            ? "Finding user..."
            : "Creating invitation link...",
    });
    await expect(status).toBeVisible();
    expect(
      await status.evaluate(
        (element) => element.closest('[aria-busy="true"]') === null
      )
    ).toBe(true);
    await request.fulfill({ status: 500, json: { error: "Mock failure" } });
  });

test("shows team input boundaries and keyboard-focused options with sufficient contrast", async ({
  page,
}) => {
  await page.goto("/board/mock?review=team");
  const border = await page
    .getByLabel("Team name", { exact: true })
    .evaluate((element) => getComputedStyle(element).borderTopColor);
  await page.getByRole("button", { name: "Members", exact: true }).click();
  await page.getByRole("combobox", { name: "Role for Alex" }).click();
  await page.keyboard.press("ArrowDown");
  const option = page.getByRole("option", { name: "Member", exact: true });
  await expect(option).toBeFocused();
  const focused = await option.evaluate((element) => ({
    shadow: getComputedStyle(element).boxShadow,
    ring: getComputedStyle(element).getPropertyValue("--tw-ring-color"),
    background: getComputedStyle(element).backgroundColor,
  }));
  const ratios = await page.evaluate(
    ({ border, focused }) => {
      function luminance(color: string) {
        const canvas = document.createElement("canvas");
        canvas.width = 1;
        canvas.height = 1;
        const context = canvas.getContext("2d");
        if (!context) throw new Error("Canvas unavailable");
        context.fillStyle = color;
        context.fillRect(0, 0, 1, 1);
        const [red, green, blue] = context.getImageData(0, 0, 1, 1).data;
        const [r, g, b] = [red, green, blue].map((value) => {
          const s = value / 255;
          return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
        });
        return r * 0.2126 + g * 0.7152 + b * 0.0722;
      }
      function contrast(a: string, b: string) {
        const x = luminance(a),
          y = luminance(b);
        return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
      }
      return {
        inputOnWhite: contrast(border, "#FFFFFF"),
        inputOnPage: contrast(border, "#F8FAFC"),
        focusOnWhite: contrast(focused.ring, "#FFFFFF"),
        focusOnFill: contrast(focused.ring, focused.background),
      };
    },
    { border, focused }
  );
  expect(focused.shadow).not.toBe("none");
  for (const ratio of Object.values(ratios))
    expect(ratio).toBeGreaterThanOrEqual(3);
  await test.info().attach("team-control-contrast.json", {
    body: JSON.stringify({ border, focused, ratios }, null, 2),
    contentType: "application/json",
  });
  await writeFile(
    ".superpowers/sdd/2026-11-28-team-feature/task-7-fix1-contrast.json",
    JSON.stringify({ border, focused, ratios }, null, 2)
  );
  await page.screenshot({
    path: ".superpowers/sdd/2026-11-28-team-feature/task-7-fix1-role-focus.png",
    fullPage: true,
    animations: "disabled",
  });
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.setViewportSize({ width: 390, height: 900 });
  await page.getByRole("combobox", { name: "Expires after" }).click();
  await page.keyboard.press("ArrowDown");
  await expect(
    page.getByRole("option", { name: "1 Month", exact: true })
  ).toBeFocused();
  await page.screenshot({
    path: ".superpowers/sdd/2026-11-28-team-feature/task-7-fix1-expiry-focus-390.png",
    fullPage: true,
    animations: "disabled",
  });
});
