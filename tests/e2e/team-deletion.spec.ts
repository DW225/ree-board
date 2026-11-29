import { expect, test } from "@playwright/test";
import type { Page, Route } from "@playwright/test";
const success = <T>(data: T) => ({ success: true, data });
const preview = {
  teamId: "team",
  teamName: "Product",
  boards: [
    { id: "active", title: "Sprint review", state: 0 },
    { id: "archived", title: "Past review", state: 1 },
  ],
};
async function openDeletionDialog(page: Page) {
  await page.goto("/board/mock?review=team");
  await page.getByRole("button", { name: "Delete team", exact: true }).click();
  return page.getByRole("dialog");
}

test.beforeEach(async ({ page }) => {
  // These component fixtures use mock endpoints and cannot run against the real app.
  test.skip(process.env.E2E_MOCK !== "1", "Uses only isolated mock actions.");
  await page.route("**/*", (route) =>
    new URL(route.request().url()).origin === "http://127.0.0.1:3100"
      ? route.continue()
      : route.abort("blockedbyclient")
  );
  await page.route("**/mock/preview-team-deletion", (route) =>
    route.fulfill({ json: success(preview) })
  );
  await page.route("**/mock/team-data", (route) =>
    route.fulfill({
      json: {
        team: {
          id: "team",
          name: "Product",
          role: "owner",
          createdAt: "2026-11-28",
          updatedAt: "2026-11-28",
        },
        members: [],
        links: [],
      },
    })
  );
});
test("loads an Owner preview on open, gives no destructive default, and returns focus on Escape", async ({
  page,
}) => {
  const held = Promise.withResolvers<Route>();
  let deletes = 0;
  await page.route("**/mock/preview-team-deletion", (route) => {
    held.resolve(route);
  });
  await page.route("**/mock/delete-team", (route) => {
    deletes++;
    return route.fulfill({ json: success({ mode: "delete", boardCount: 2 }) });
  });
  await page.goto("/board/mock?review=team");
  const opener = page.getByRole("button", { name: "Delete team", exact: true });
  await opener.click();
  const request = await held.promise;
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("heading")).toBeFocused();
  const status = dialog.getByRole("status");
  await expect(status).toHaveText("Loading deletion preview...");
  expect(
    await status.evaluate(
      (element) => element.closest('[aria-busy="true"]') === null
    )
  ).toBe(true);
  expect(request.request().postDataJSON()).toEqual({ teamId: "team" });
  await request.fulfill({ json: success(preview) });
  await expect(dialog).toContainText("2 boards: 1 active, 1 archived.");
  await expect(dialog).toContainText("alex@example.invalid");
  await expect(dialog).toContainText(
    "People with only team access lose access."
  );
  await expect(
    dialog.getByRole("radio", { name: /Keep boards as personal/ })
  ).not.toBeChecked();
  await expect(
    dialog.getByRole("radio", { name: /Permanently delete/ })
  ).not.toBeChecked();
  await expect(
    dialog.getByRole("button", {
      name: "Delete team and keep boards",
      exact: true,
    })
  ).toBeDisabled();
  expect(deletes).toBe(0);
  await page.keyboard.press("Escape");
  await expect(opener).toBeFocused();
});
test("preserves boards only after an explicit choice and locks repeated pending deletion", async ({
  page,
}) => {
  const held = Promise.withResolvers<Route>();
  let calls = 0;
  await page.route("**/mock/delete-team", (route) => {
    calls++;
    held.resolve(route);
  });
  const dialog = await openDeletionDialog(page);
  await dialog.getByRole("radio", { name: /Keep boards as personal/ }).check();
  await dialog
    .getByRole("button", { name: "Delete team and keep boards", exact: true })
    .click();
  const request = await held.promise;
  expect(request.request().postDataJSON()).toEqual({
    teamId: "team",
    mode: "personal",
    expectedBoardIds: ["active", "archived"],
  });
  await expect(
    dialog.getByRole("button", {
      name: "Delete team and keep boards",
      exact: true,
    })
  ).toBeDisabled();
  await expect(dialog.getByRole("status")).toHaveText("Deleting team...");
  await expect(dialog.getByRole("heading")).toBeFocused();
  expect(
    await dialog
      .getByRole("status")
      .evaluate((element) => element.closest('[aria-busy="true"]') === null)
  ).toBe(true);
  await page.keyboard.press("Enter");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeVisible();
  await expect(
    dialog.getByRole("button", { name: "Cancel", exact: true })
  ).toBeDisabled();
  await dialog.getByRole("button", { name: "Close", exact: true }).click();
  await expect(dialog).toBeVisible();
  expect(calls).toBe(1);
  await request.fulfill({ json: success({ mode: "personal", boardCount: 2 }) });
  await expect(page).toHaveURL(/\/board$/);
  await expect(dialog.getByRole("status")).toHaveText(
    "Team deleted. Opening your personal boards..."
  );
});
test("requires the exact current team name before permanent deletion", async ({
  page,
}) => {
  const requests: unknown[] = [];
  await page.route("**/mock/delete-team", (route) => {
    requests.push(route.request().postDataJSON());
    return route.fulfill({ json: success({ mode: "delete", boardCount: 2 }) });
  });
  const dialog = await openDeletionDialog(page);
  await dialog.getByRole("radio", { name: /Permanently delete/ }).check();
  const name = dialog.getByLabel("Type Product to confirm");
  await name.fill("product");
  await dialog
    .getByRole("button", { name: "Delete team and boards", exact: true })
    .click();
  await expect(name).toHaveAttribute("aria-invalid", "true");
  expect(requests).toHaveLength(0);
  await dialog.getByRole("button", { name: "Refresh preview" }).click();
  await expect(name).toHaveValue("product");
  await expect(name).toHaveAttribute("aria-invalid", "false");
  await expect(dialog.locator("#delete-team-name-error")).toBeEmpty();
  await dialog
    .getByRole("button", { name: "Delete team and boards", exact: true })
    .click();
  await expect(name).toHaveAttribute("aria-invalid", "true");
  expect(requests).toHaveLength(0);
  await name.fill("  Product  ");
  await expect(name).toHaveAttribute("aria-invalid", "false");
  await dialog
    .getByRole("button", { name: "Delete team and boards", exact: true })
    .click();
  await expect(page).toHaveURL(/\/team$/);
  expect(requests).toEqual([
    {
      teamId: "team",
      mode: "delete",
      expectedBoardIds: ["active", "archived"],
      confirmationName: "Product",
    },
  ]);
});
for (const dismissal of ["Cancel", "Escape", "Close"]) {
  test(`allows ${dismissal} during preview loading and ignores its late result after reopening`, async ({
    page,
  }) => {
    const held = Promise.withResolvers<Route>();
    let previews = 0;
    await page.route("**/mock/preview-team-deletion", (route) => {
      if (++previews === 1) {
        held.resolve(route);
        return;
      }
      return route.fulfill({
        json: success({
          ...preview,
          teamName: "Current Product",
          boards: [{ id: "current", title: "Current review", state: 0 }],
        }),
      });
    });
    const dialog = await openDeletionDialog(page);
    const request = await held.promise;
    await expect(dialog.getByRole("status")).toHaveText(
      "Loading deletion preview..."
    );
    if (dismissal === "Escape") await page.keyboard.press("Escape");
    else
      await dialog
        .getByRole("button", { name: dismissal, exact: true })
        .click();
    await expect(dialog).toBeHidden();
    const opener = page.getByRole("button", {
      name: "Delete team",
      exact: true,
    });
    await expect(opener).toBeFocused();
    await opener.click();
    await expect(dialog.getByRole("heading")).toHaveText(
      "Delete Current Product?"
    );
    await expect(
      dialog.getByRole("button", { name: "Refresh preview" })
    ).toBeEnabled();
    const choice = dialog.getByRole("radio", {
      name: /Keep boards as personal/,
    });
    await choice.focus();
    await expect(choice).toBeFocused();
    const finished = page.waitForEvent("requestfinished", {
      predicate: (finishedRequest) => finishedRequest === request.request(),
    });
    if (dismissal === "Close") await request.fulfill({ status: 500 });
    else
      await request.fulfill({
        json:
          dismissal === "Cancel"
            ? success(preview)
            : { success: false, error: "owner_required" },
      });
    await finished;
    await page.evaluate(
      () =>
        new Promise<void>((resolve) => {
          requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
        })
    );
    await expect(choice).toBeFocused();
    await expect(dialog.getByRole("heading")).toHaveText(
      "Delete Current Product?"
    );
    await expect(
      dialog.getByRole("list", { name: "Affected boards" })
    ).toHaveText("Current review · Active");
    await expect(
      dialog.getByRole("alert").filter({ hasText: /.+/ })
    ).toHaveCount(0);
    await expect(
      dialog.getByRole("radio", { name: /Permanently delete/ })
    ).not.toBeChecked();
  });
}
test("keeps choices and input after a stale-set failure and refreshes only on explicit request", async ({
  page,
}) => {
  let previews = 0;
  const requests: unknown[] = [];
  await page.route("**/mock/preview-team-deletion", (route) =>
    route.fulfill({
      json: success(
        ++previews === 1
          ? preview
          : {
              ...preview,
              boards: [
                preview.boards[0],
                { id: "replacement", title: "Replacement review", state: 1 },
              ],
            }
      ),
    })
  );
  await page.route("**/mock/delete-team", (route) => {
    requests.push(route.request().postDataJSON());
    return requests.length === 1
      ? route.fulfill({
          json: { success: false, error: "stale_boards" },
        })
      : route.fulfill({ json: success({ mode: "delete", boardCount: 2 }) });
  });
  const dialog = await openDeletionDialog(page);
  await dialog.getByRole("radio", { name: /Permanently delete/ }).check();
  const name = dialog.getByLabel("Type Product to confirm");
  await name.fill("Product");
  await dialog
    .getByRole("button", { name: "Delete team and boards", exact: true })
    .click();
  await expect(
    dialog.getByRole("alert").filter({ hasText: "Refresh the preview" })
  ).toBeVisible();
  await expect(name).toHaveValue("Product");
  await expect(name).toHaveAttribute("aria-invalid", "false");
  await expect(
    dialog.getByRole("radio", { name: /Permanently delete/ })
  ).toBeChecked();
  await expect(page.locator("#team-name")).toHaveAttribute(
    "aria-invalid",
    "false"
  );
  expect(previews).toBe(1);
  expect(requests).toHaveLength(1);
  await dialog.getByRole("button", { name: "Refresh preview" }).click();
  await expect(
    dialog.getByText("Replacement review · Archived", { exact: true })
  ).toBeVisible();
  await expect(dialog.getByLabel("Type Product to confirm")).toHaveValue(
    "Product"
  );
  expect(requests).toHaveLength(1);
  await dialog
    .getByRole("button", { name: "Delete team and boards", exact: true })
    .click();
  await expect(page).toHaveURL(/\/team$/);
  expect(requests[1]).toEqual({
    teamId: "team",
    mode: "delete",
    expectedBoardIds: ["active", "replacement"],
    confirmationName: "Product",
  });
});
test("retries a failed preview and uses one simple confirmation for an empty team", async ({
  page,
}) => {
  let calls = 0;
  let submitted: unknown;
  await page.route("**/mock/preview-team-deletion", (route) =>
    ++calls === 1
      ? route.fulfill({
          json: { success: false, error: "owner_required" },
        })
      : route.fulfill({ json: success({ ...preview, boards: [] }) })
  );
  await page.route("**/mock/delete-team", (route) => {
    submitted = route.request().postDataJSON();
    return route.fulfill({ json: success({ mode: "delete", boardCount: 0 }) });
  });
  const dialog = await openDeletionDialog(page);
  await expect(
    dialog
      .getByRole("alert")
      .filter({ hasText: "Team owner access is required" })
  ).toBeVisible();
  await dialog.getByRole("button", { name: "Refresh preview" }).click();
  await expect(dialog).toContainText("This team has no boards.");
  await expect(dialog.getByRole("radio")).toHaveCount(0);
  await expect(dialog.getByRole("textbox")).toHaveCount(0);
  await dialog
    .getByRole("button", { name: "Delete team", exact: true })
    .click();
  await expect(page).toHaveURL(/\/team$/);
  expect(submitted).toEqual({
    teamId: "team",
    mode: "delete",
    expectedBoardIds: [],
  });
});
test("retains a failed personal choice, leaves valid settings alone, and returns focus on Cancel", async ({
  page,
}) => {
  await page.route("**/mock/delete-team", (route) =>
    route.fulfill({
      json: { success: false, error: "internal" },
    })
  );
  await page.goto("/board/mock?review=team");
  const opener = page.getByRole("button", { name: "Delete team", exact: true });
  await opener.click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("radio", { name: /Keep boards as personal/ }).check();
  await dialog
    .getByRole("button", { name: "Delete team and keep boards", exact: true })
    .click();
  await expect(
    dialog
      .getByRole("alert")
      .filter({ hasText: "Could not complete the request" })
  ).toBeVisible();
  await expect(
    dialog.getByRole("radio", { name: /Keep boards as personal/ })
  ).toBeChecked();
  await expect(
    dialog.getByRole("button", {
      name: "Delete team and keep boards",
      exact: true,
    })
  ).toBeEnabled();
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(opener).toBeFocused();
  await expect(page.getByLabel("Team name", { exact: true })).toHaveAttribute(
    "aria-invalid",
    "false"
  );
  await opener.click();
  await expect(
    page
      .getByRole("dialog")
      .getByRole("radio", { name: /Keep boards as personal/ })
  ).not.toBeChecked();
});
for (const width of [1280, 390])
  test(`fits deletion choices and keyboard focus at ${width}px`, async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width, height: 1000 });
    const dialog = await openDeletionDialog(page);
    await expect(
      dialog.getByRole("radio", { name: /Permanently delete/ })
    ).toBeVisible();
    await dialog.getByRole("radio", { name: /Permanently delete/ }).check();
    const name = dialog.getByLabel("Type Product to confirm");
    await name.fill("Product");
    await expect(dialog).toHaveCSS("opacity", "1");
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth
      )
    ).toBe(true);
    await page.keyboard.press("Tab");
    await expect(
      dialog.getByRole("button", { name: "Cancel", exact: true })
    ).toBeFocused();
    await page.screenshot({
      path: testInfo.outputPath(`deletion-choices-${width}.png`),
      fullPage: true,
      animations: "disabled",
    });
  });

test("hides unexpected transport details and retains the personal choice", async ({
  page,
}) => {
  await page.route("**/mock/delete-team", (route) =>
    route.fulfill({
      status: 500,
      json: { error: "Unpublished database diagnostic details" },
    })
  );
  const dialog = await openDeletionDialog(page);
  await dialog.getByRole("radio", { name: /Keep boards as personal/ }).check();
  await dialog
    .getByRole("button", { name: "Delete team and keep boards", exact: true })
    .click();
  await expect(
    dialog
      .getByRole("alert")
      .filter({ hasText: "Could not complete the request. Please try again." })
  ).toBeVisible();
  await expect(dialog).not.toContainText(
    "Unpublished database diagnostic details"
  );
  await expect(
    dialog.getByRole("radio", { name: /Keep boards as personal/ })
  ).toBeChecked();
});
test("scrolls an overflowing board preview with the keyboard", async ({
  page,
}, testInfo) => {
  await page.route("**/mock/preview-team-deletion", (route) =>
    route.fulfill({
      json: success({
        ...preview,
        boards: Array.from({ length: 40 }, (_, index) => ({
          id: `board-${index}`,
          title: `Review ${index + 1}`,
          state: 0,
        })),
      }),
    })
  );
  const dialog = await openDeletionDialog(page);
  const list = dialog.getByRole("list", { name: "Affected boards" });
  await expect(list.getByRole("listitem")).toHaveCount(40);
  await expect(dialog.getByRole("heading")).toBeFocused();
  // macOS WebKit can skip buttons under its default keyboard preference.
  for (let index = 0; index < 3; index++) {
    await page.keyboard.press("Tab");
    if (await list.evaluate((element) => element === document.activeElement))
      break;
  }
  await expect(list).toBeFocused();
  await expect(list).toHaveCSS("outline-style", "solid");
  await expect(list).toHaveCSS("outline-width", "2px");
  for (let index = 0; index < 12; index++) {
    const position = await list.evaluate((element) => ({
      top: element.scrollTop,
      max: element.scrollHeight - element.clientHeight,
    }));
    if (position.top >= position.max - 1) break;
    await page.keyboard.press("PageDown");
    await expect
      .poll(() => list.evaluate((element) => element.scrollTop))
      .toBeGreaterThan(position.top);
  }
  await expect
    .poll(() =>
      list.evaluate((element) => {
        const last = element.lastElementChild?.getBoundingClientRect();
        const bounds = element.getBoundingClientRect();
        return (
          element.scrollTop > 0 &&
          !!last &&
          last.top >= bounds.top &&
          last.bottom <= bounds.bottom + 1
        );
      })
    )
    .toBe(true);
  await page.screenshot({
    path: testInfo.outputPath("deletion-scroll.png"),
    fullPage: true,
    animations: "disabled",
  });
});
