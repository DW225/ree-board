import { randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { createClient as createSqlClient } from "@libsql/client";
import type { Page, Request, TestInfo } from "@playwright/test";
import { Role } from "../../../lib/constants/role";
import { BoardState } from "../../../lib/constants/board";
import journal from "../../../drizzle/meta/_journal.json";
import { test, expect, run } from "./fixtures";
import { createBoard, createTeam, signUp, teamInvitation } from "./helpers";
import { emailCode, mailIds, waitForMail } from "./mail";

async function captureDestinationFocus(
  page: Page,
  info: TestInfo,
  name: string,
  heading: string | RegExp
) {
  await expect(
    page.getByRole("heading", { name: heading, level: 1 })
  ).toBeVisible();
  await expect(
    page.getByRole("status").filter({ hasText: /^\d+ boards? loaded\.$/ })
  ).toBeVisible();
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
      )
  );
  await expect.soft
    .poll(
      () =>
        page.evaluate(() => {
          const active = document.activeElement;
          const title = document.querySelector("h1");
          return (
            !!active &&
            active !== document.body &&
            (active === title ||
              active.contains(title) ||
              !!active.closest("main"))
          );
        }),
      {
        timeout: 2000,
        message:
          "Destination focus must not remain on BODY after page readiness",
      }
    )
    .toBe(true);
  for (const afterTab of [false, true]) {
    if (afterTab) await page.keyboard.press("Tab");
    const file = info.outputPath(
      name + (afterTab ? "-tab-focus.json" : "-focus.json")
    );
    await writeFile(
      file,
      await page.evaluate(() =>
        JSON.stringify({
          tag: document.activeElement?.tagName,
          heading: document.activeElement?.matches("h1,h2"),
          insideMain: !!document.activeElement?.closest("main"),
        })
      )
    );
    await info.attach(name + (afterTab ? "-tab-focus.json" : "-focus.json"), {
      path: file,
      contentType: "application/json",
    });
  }
}

async function addDirect(page: Page, email: string) {
  await page.getByRole("button", { name: "View board members" }).click();
  await page.getByPlaceholder("name@example.com").fill(email);
  await page.getByRole("button", { name: "Invite", exact: true }).click();
  await expect(page.getByText("Member invited successfully.")).toBeVisible();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Close", exact: true })
    .first()
    .click();
}

function capture(page: Page, marker: string) {
  return page.waitForRequest(
    (request) =>
      request.method() === "POST" &&
      !!request.headers()["next-action"] &&
      !!request.postData()?.includes(marker)
  );
}

test("inline team creation keeps progress outside busy content, retains failed input, and prevents pending dismissal", async ({
  page,
}, info) => {
  test.setTimeout(90_000);
  await signUp(page);
  const name = `Inline ${randomUUID()}`;
  await page.setViewportSize({ width: 390, height: 520 });
  await page
    .getByRole("button", { name: /create.*board/i })
    .first()
    .click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Board Name").fill(`Inline board ${randomUUID()}`);
  await dialog.getByRole("radio", { name: "Private", exact: true }).focus();
  await page.keyboard.press("ArrowLeft");
  await expect(
    dialog.getByRole("radio", { name: "Team", exact: true })
  ).toBeChecked();
  await expect(
    dialog.getByText("You do not own any destination teams.")
  ).toBeVisible();
  await dialog
    .getByRole("button", { name: "Create team", exact: true })
    .click();
  const input = dialog.getByRole("textbox", { name: "Team name", exact: true });
  await expect(input).toBeFocused();
  await input.fill(name);
  const sql = createSqlClient({ url: run.libsqlOrigin });
  let release = () => {};
  try {
    await page.route("**/*", (route) => {
      const request = route.request();
      if (
        request.method() === "POST" &&
        request.headers()["next-action"] &&
        request.postData()?.includes(name)
      )
        return route.abort("failed");
      return route.fallback();
    });
    await dialog
      .getByRole("button", { name: "Save team", exact: true })
      .click();
    await expect(dialog.getByRole("alert")).toContainText(
      "Could not create team. Please try again."
    );
    await expect(input).toHaveValue(name);
    expect(
      (
        await sql.execute({
          sql: "SELECT id FROM team WHERE name = ?",
          args: [name],
        })
      ).rows
    ).toHaveLength(0);
    await page.unroute("**/*");
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let saved = false;
    await page.route("**/*", async (route) => {
      const request = route.request();
      if (
        request.method() !== "POST" ||
        !request.headers()["next-action"] ||
        !request.postData()?.includes(name)
      )
        return route.fallback();
      const response = await route.fetch();
      saved = true;
      await gate;
      await route.fulfill({ response });
    });
    await dialog
      .getByRole("button", { name: "Save team", exact: true })
      .click();
    await expect.poll(() => saved).toBe(true);
    const progress = dialog
      .getByRole("status")
      .filter({ hasText: "Creating team..." });
    await expect(progress).toBeVisible();
    expect(
      await progress.evaluate(
        (node) => node.closest('[aria-busy="true"]') === null
      )
    ).toBe(true);
    await page.keyboard.press("Escape");
    await expect(dialog).toBeVisible();
    await page.mouse.click(3, 3);
    await expect(dialog).toBeVisible();
    await expect(input).toHaveValue(name);
    await expect(
      dialog.getByRole("button", { name: "Creating team...", exact: true })
    ).toBeDisabled();
    release();
    await expect(
      dialog.getByRole("combobox", { name: "Team", exact: true })
    ).toBeFocused();
    await expect(
      dialog.getByRole("combobox", { name: "Team", exact: true })
    ).toContainText(name);
    await page.screenshot({ path: info.outputPath("inline-team-mobile.png") });
    await dialog
      .getByRole("button", { name: "Create Board", exact: true })
      .click();
    await expect(dialog).toBeHidden();
    expect(
      (
        await sql.execute({
          sql: "SELECT team_member.role FROM team_member JOIN team ON team.id = team_member.team_id WHERE team.name = ?",
          args: [name],
        })
      ).rows
    ).toEqual([{ role: "owner" }]);
  } finally {
    release();
    await page.unroute("**/*");
    sql.close();
  }
});

async function replay(
  page: Page,
  path: string,
  action: Request,
  originalName: string,
  rejectedName: string
) {
  return page.context().request.post(path, {
    headers: {
      "next-action": action.headers()["next-action"],
      "content-type": action.headers()["content-type"],
      origin: run.appOrigin,
    },
    data: action.postData()!.replaceAll(originalName, rejectedName),
  });
}

test("invitation signup requires explicit Join and removal preserves only direct board access", async ({
  page,
  sessions,
}, info) => {
  test.setTimeout(180_000);
  await signUp(page);
  const name = `Access team ${randomUUID()}`;
  const teamPath = await createTeam(page, name);
  const teamId = teamPath.split("/").at(-1)!;
  const invitation = await teamInvitation(page, teamPath);
  const context = await sessions();
  const memberPage = await context.newPage();
  await memberPage.goto(invitation);
  await expect(
    memberPage.getByRole("button", { name: "Join team", exact: true })
  ).toHaveCount(0);
  await memberPage
    .getByRole("link", { name: "Sign in or create an account" })
    .click();
  const member = await signUp(memberPage, invitation);
  const sql = createSqlClient({ url: run.libsqlOrigin });
  try {
    const migrations = (
      await sql.execute(
        "SELECT created_at FROM __drizzle_migrations ORDER BY created_at"
      )
    ).rows;
    expect(migrations).toHaveLength(journal.entries.length);
    expect(migrations.at(-1)?.created_at).toBe(journal.entries.at(-1)?.when);
    expect((await sql.execute("PRAGMA foreign_key_check")).rows).toEqual([]);
    const user = (
      await sql.execute({
        sql: "SELECT id, name FROM user WHERE email = ?",
        args: [member.email],
      })
    ).rows[0];
    expect(user.name).toBe(member.name);
    const membership = () =>
      sql.execute({
        sql: "SELECT role FROM team_member WHERE team_id = ? AND user_id = ?",
        args: [teamId, user.id],
      });
    expect((await membership()).rows).toHaveLength(0);
    await memberPage
      .getByRole("button", { name: "Join team", exact: true })
      .click();
    await expect.poll(() => new URL(memberPage.url()).pathname).toBe(teamPath);
    await captureDestinationFocus(memberPage, info, "team-join", name);
    expect((await membership()).rows).toEqual([{ role: "member" }]);
    await memberPage.goto(`${teamPath}?view=settings`);
    await expect(
      memberPage.getByRole("button", { name: "Save name" })
    ).toHaveCount(0);
    await expect(
      memberPage.getByRole("button", { name: "Delete team", exact: true })
    ).toHaveCount(0);
    await page.getByRole("button", { name: "Leave team", exact: true }).click();
    await page.getByRole("button", { name: "Confirm leave" }).click();
    await expect(page.getByRole("dialog").getByRole("alert")).toContainText(
      "at least one owner"
    );
    await page.keyboard.press("Escape");
    const renamed = `${name} renamed`;
    await page.getByLabel("Team name", { exact: true }).fill(renamed);
    const request = capture(page, renamed);
    await page.getByRole("button", { name: "Save name" }).click();
    const action = await request;
    await expect(
      page.getByText("Team name saved.", { exact: true })
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { name: renamed, level: 1, exact: true })
    ).toBeVisible();
    await expect(
      page.getByText("Team name saved.", { exact: true })
    ).toBeFocused();
    const denied = await replay(
      memberPage,
      `${teamPath}?view=settings`,
      action,
      renamed,
      `Denied member ${randomUUID()}`
    );
    expect((await denied.text()).includes("owner_required")).toBe(true);
    expect(
      (
        await sql.execute({
          sql: "SELECT name FROM team WHERE id = ?",
          args: [teamId],
        })
      ).rows[0].name
    ).toBe(renamed);

    await page.goto(teamPath);
    const inherited = await createBoard(
      page,
      `Inherited active ${randomUUID()}`
    );
    await page.goto(teamPath);
    const direct = await createBoard(page, `Direct archived ${randomUUID()}`);
    await addDirect(page, member.email);
    const directId = direct.split("/").at(-1)!;
    await page.getByRole("button", { name: "View board members" }).click();
    const role = page.getByRole("combobox", {
      name: `Direct role for ${member.name}`,
      exact: true,
    });
    await role.click();
    await expect(
      page.getByRole("option", { name: "Guest", exact: true })
    ).toBeDisabled();
    await page.keyboard.press("Escape");
    await expect(role).toBeFocused();
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect(role).toBeFocused();
    const directRow = (
      await sql.execute({
        sql: "SELECT id FROM member WHERE board_id = ? AND user_id = ?",
        args: [directId, user.id],
      })
    ).rows[0];
    await sql.execute({
      sql: "DELETE FROM member WHERE id = ?",
      args: [directRow.id],
    });
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect(role).toHaveCount(0);
    await expect(page.getByPlaceholder("Search Members")).toBeFocused();
    await sql.execute({
      sql: "INSERT INTO member(id, board_id, user_id, role) VALUES (?, ?, ?, ?)",
      args: [directRow.id, directId, user.id, Role.member],
    });
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect(role).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(
      page.getByRole("button", { name: "View board members" })
    ).toBeFocused();
    await sql.execute({
      sql: "UPDATE board SET state = ? WHERE id = ?",
      args: [BoardState.archived, directId],
    });
    expect(
      (
        await sql.execute({
          sql: "SELECT role FROM member WHERE board_id = ? AND user_id = ?",
          args: [directId, user.id],
        })
      ).rows
    ).toEqual([{ role: Role.member }]);
    expect(
      (
        await sql.execute({
          sql: "SELECT id FROM member WHERE board_id = ? AND user_id = ?",
          args: [inherited.split("/").at(-1)!, user.id],
        })
      ).rows
    ).toHaveLength(0);
    await memberPage.goto(inherited);
    await expect(
      memberPage
        .getByRole("button", { name: "Add a card", exact: true })
        .first()
    ).toBeVisible();
    await memberPage.goto(direct);
    await expect(memberPage.getByTestId("local-realtime-status")).toBeVisible();
    await memberPage.goto(inherited);
    await page.goto(`${teamPath}?view=members`);
    const teamRole = page.getByRole("combobox", {
      name: `Role for ${member.name}`,
      exact: true,
    });
    await teamRole.click();
    await page.getByRole("option", { name: "Owner", exact: true }).click();
    await expect(teamRole).toHaveText("Owner");
    expect((await membership()).rows).toEqual([{ role: "owner" }]);
    await memberPage.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect(
      memberPage.getByRole("button", { name: "Open invite link manager" })
    ).toBeVisible();
    await teamRole.click();
    await page.getByRole("option", { name: "Member", exact: true }).click();
    await expect(teamRole).toHaveText("Member");
    expect((await membership()).rows).toEqual([{ role: "member" }]);
    await memberPage.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect(
      memberPage.getByRole("button", { name: "Open invite link manager" })
    ).toHaveCount(0);
    await page.screenshot({
      path: info.outputPath("team-members-desktop.png"),
      fullPage: true,
    });
    await page
      .getByRole("button", { name: `Remove ${member.name}`, exact: true })
      .last()
      .click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toContainText("keeps any direct board access");
    await dialog.getByRole("button", { name: "Confirm removal" }).click();
    await expect(dialog).toBeHidden();
    await expect(
      page.getByRole("heading", { name: "Members", exact: true })
    ).toBeFocused();
    await memberPage.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect.poll(() => new URL(memberPage.url()).pathname).toBe("/board");
    await captureDestinationFocus(
      memberPage,
      info,
      "board-access-loss",
      /^Welcome back,/
    );
    await expect(
      memberPage.getByText("Your board access has ended.", { exact: true })
    ).toBeVisible();
    expect((await membership()).rows).toHaveLength(0);
    await memberPage.goto(direct);
    await expect(memberPage.getByTestId("local-realtime-status")).toBeVisible();
    expect(
      (
        await sql.execute({
          sql: "SELECT role FROM member WHERE board_id = ? AND user_id = ?",
          args: [directId, user.id],
        })
      ).rows
    ).toEqual([{ role: Role.member }]);
    await memberPage.goto(invitation);
    await memberPage
      .getByRole("button", { name: "Join team", exact: true })
      .click();
    await expect.poll(() => new URL(memberPage.url()).pathname).toBe(teamPath);
    await memberPage.setViewportSize({ width: 390, height: 640 });
    const menu = memberPage.getByRole("button", { name: "Open menu" });
    await menu.focus();
    await memberPage.keyboard.press("Enter");
    await expect(
      memberPage.locator('[aria-label="Open menu"]')
    ).toHaveAttribute("aria-expanded", "true");
    await memberPage
      .getByRole("dialog")
      .getByRole("link", { name: "Teams", exact: true })
      .click();
    await expect(
      memberPage.getByRole("heading", { name: "Teams", exact: true })
    ).toBeVisible();
    await memberPage.screenshot({
      path: info.outputPath("teams-mobile.png"),
      fullPage: true,
    });
    expect(
      await memberPage.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth
      )
    ).toBe(true);
  } finally {
    sql.close();
  }
});

test("password and email-code sign-in return to the team invitation without joining", async ({
  page,
  sessions,
}) => {
  test.setTimeout(150_000);
  await signUp(page);
  const path = await createTeam(page, `Auth return ${randomUUID()}`);
  const invitation = await teamInvitation(page, path);
  const memberPage = await (await sessions()).newPage();
  const account = await signUp(memberPage);
  const sql = createSqlClient({ url: run.libsqlOrigin });
  try {
    const userId = (
      await sql.execute({
        sql: "SELECT id FROM user WHERE email = ?",
        args: [account.email],
      })
    ).rows[0].id;
    for (const mode of ["password", "otp"] as const) {
      await memberPage.context().clearCookies();
      await memberPage.goto(invitation);
      await memberPage
        .getByRole("link", { name: "Sign in or create an account" })
        .click();
      await memberPage
        .getByRole("button", { name: "Already have an account?" })
        .click();
      if (mode === "otp")
        await memberPage
          .getByRole("button", { name: "Magic Link", exact: true })
          .click();
      await memberPage
        .getByLabel("Email address", { exact: true })
        .fill(account.email);
      const before = await mailIds(account.email);
      if (mode === "password")
        await memberPage
          .getByLabel("Password", { exact: true })
          .fill(account.password);
      await memberPage
        .getByRole("button", { name: "Verify for local test" })
        .click();
      if (mode === "password")
        await memberPage
          .getByRole("button", { name: "Sign in", exact: true })
          .click();
      else {
        await memberPage
          .getByRole("button", { name: "Send code", exact: true })
          .click();
        const mail = await waitForMail(
          account.email,
          "Ree Board: sign-in code",
          before
        );
        const code = emailCode(mail.HTML);
        for (let index = 0; index < 6; index++)
          await memberPage
            .getByLabel(`Digit ${index + 1} of verification code`)
            .fill(code[index]);
        await memberPage
          .getByRole("button", { name: "Verify code", exact: true })
          .click();
      }
      await expect
        .poll(() => new URL(memberPage.url()).pathname)
        .toBe(invitation);
      await expect(
        memberPage.getByRole("button", { name: "Join team", exact: true })
      ).toBeVisible();
      expect(
        (
          await sql.execute({
            sql: "SELECT id FROM team_member WHERE team_id = ? AND user_id = ?",
            args: [path.split("/").at(-1)!, userId],
          })
        ).rows
      ).toHaveLength(0);
    }
  } finally {
    sql.close();
  }
});

test("temporary guest upgrades at a team invitation and joins only after registration", async ({
  page,
  sessions,
}) => {
  test.setTimeout(150_000);
  await signUp(page);
  const teamPath = await createTeam(page, `Upgrade team ${randomUUID()}`);
  const teamId = teamPath.split("/").at(-1)!;
  const invitation = await teamInvitation(page, teamPath);
  await page.goto("/board");
  const board = await createBoard(page, `Guest continuity ${randomUUID()}`);
  await page.getByRole("button", { name: "Open invite link manager" }).click();
  await page.getByRole("radio", { name: "Guest", exact: true }).click();
  await page
    .getByRole("button", { name: "Create Magic Link", exact: true })
    .click();
  const code = page.getByRole("dialog").locator("code");
  await expect(code).toContainText("/invite/");
  const guestInvitation = new URL((await code.innerText()).trim());
  expect(guestInvitation.origin).toBe(run.appOrigin);
  const guestPage = await (await sessions()).newPage();
  await guestPage.goto(guestInvitation.href);
  await guestPage
    .getByRole("button", { name: "Verify for local test" })
    .click();
  await expect.poll(() => new URL(guestPage.url()).pathname).toBe(board);
  const sql = createSqlClient({ url: run.libsqlOrigin });
  try {
    const original = (
      await sql.execute({
        sql: "SELECT user.id, user.supabase_id FROM user JOIN member ON member.user_id = user.id WHERE member.board_id = ? AND member.role = ?",
        args: [board.split("/").at(-1)!, Role.guest],
      })
    ).rows[0];
    await guestPage.goto(invitation);
    await expect(
      guestPage.getByRole("button", { name: "Join team", exact: true })
    ).toHaveCount(0);
    const count = async () =>
      (
        await sql.execute({
          sql: "SELECT id FROM team_member WHERE team_id = ? AND user_id = ?",
          args: [teamId, original.id],
        })
      ).rows.length;
    expect(await count()).toBe(0);
    await page.goto(`${teamPath}?view=settings`);
    const updatedName = `Guest guard ${randomUUID()}`;
    await page.getByLabel("Team name", { exact: true }).fill(updatedName);
    const request = capture(page, updatedName);
    await page.getByRole("button", { name: "Save name" }).click();
    const ownerAction = await request;
    await expect(
      page.getByText("Team name saved.", { exact: true })
    ).toBeVisible();
    const denied = await replay(
      guestPage,
      `${teamPath}?view=settings`,
      ownerAction,
      updatedName,
      `Denied guest ${randomUUID()}`
    );
    expect((await denied.text()).includes("registered_required")).toBe(true);
    expect(
      (
        await sql.execute({
          sql: "SELECT name FROM team WHERE id = ?",
          args: [teamId],
        })
      ).rows[0].name
    ).toBe(updatedName);
    expect(await count()).toBe(0);
    await guestPage
      .getByRole("button", { name: "Upgrade account", exact: true })
      .click();
    const email = `team-upgrade-${randomUUID()}@ree-board.test`;
    const before = await mailIds(email);
    await guestPage
      .getByRole("dialog")
      .getByLabel("Email Address", { exact: true })
      .fill(email);
    await guestPage
      .getByRole("button", { name: "Send Verification Code", exact: true })
      .click();
    const mail = await waitForMail(
      email,
      "Ree Board: confirm email change",
      before
    );
    await guestPage
      .getByLabel("Verification Code", { exact: true })
      .fill(emailCode(mail.HTML));
    await guestPage
      .getByLabel("Display Name", { exact: true })
      .fill("Registered Team Guest");
    await guestPage
      .getByRole("button", { name: "Verify & Upgrade Account", exact: true })
      .click();
    await expect(
      guestPage.getByRole("button", { name: "Join team", exact: true })
    ).toBeVisible();
    expect(new URL(guestPage.url()).pathname).toBe(invitation);
    expect(await count()).toBe(0);
    const upgraded = (
      await sql.execute({
        sql: "SELECT user.id, user.supabase_id, user.is_guest, member.role FROM user JOIN member ON member.user_id = user.id WHERE user.id = ? AND member.board_id = ?",
        args: [original.id, board.split("/").at(-1)!],
      })
    ).rows;
    expect(upgraded).toEqual([{ ...original, is_guest: 0, role: Role.guest }]);
    await guestPage
      .getByRole("button", { name: "Join team", exact: true })
      .click();
    await expect.poll(() => new URL(guestPage.url()).pathname).toBe(teamPath);
    expect(await count()).toBe(1);
  } finally {
    sql.close();
  }
});

for (const mode of ["personal", "delete"] as const) {
  test(`production team deletion ${mode} preserves consent on stale preview and applies the chosen outcome`, async ({
    page,
    sessions,
  }, info) => {
    test.setTimeout(180_000);
    const deletingOwner = await signUp(page);
    const name = `Lifecycle ${randomUUID()}`;
    const path = await createTeam(page, name);
    const teamId = path.split("/").at(-1)!;
    const invitation = await teamInvitation(page, path);
    const memberPage = await (await sessions()).newPage();
    const member = await signUp(memberPage);
    await memberPage.goto(invitation);
    await memberPage
      .getByRole("button", { name: "Join team", exact: true })
      .click();
    await expect.poll(() => new URL(memberPage.url()).pathname).toBe(path);
    await page.goto(path);
    const board = await createBoard(page, `Lifecycle active ${randomUUID()}`);
    const content = `Lifecycle content ${randomUUID()}`;
    await page
      .getByRole("button", { name: "Add a card", exact: true })
      .first()
      .click();
    await page.getByPlaceholder("What went well this sprint?").fill(content);
    await page.getByRole("button", { name: "Add card", exact: true }).click();
    await expect(page.getByText(content, { exact: true })).toBeVisible();
    await page
      .getByRole("button", { name: "Open invite link manager" })
      .click();
    await page.getByRole("radio", { name: "Guest", exact: true }).click();
    await page
      .getByRole("button", { name: "Create Magic Link", exact: true })
      .click();
    await expect(page.getByRole("dialog").locator("code")).toContainText(
      "/invite/"
    );
    await page.keyboard.press("Escape");
    await addDirect(page, member.email);
    const otherOwnerPage = await (await sessions()).newPage();
    const otherOwner = await signUp(otherOwnerPage);
    await otherOwnerPage.goto(invitation);
    await otherOwnerPage
      .getByRole("button", { name: "Join team", exact: true })
      .click();
    await expect.poll(() => new URL(otherOwnerPage.url()).pathname).toBe(path);
    await page.goto(`${path}?view=members`);
    const otherOwnerRole = page.getByRole("combobox", {
      name: `Role for ${otherOwner.name}`,
      exact: true,
    });
    await otherOwnerRole.click();
    await page.getByRole("option", { name: "Owner", exact: true }).click();
    await expect(otherOwnerRole).toHaveText("Owner");
    await otherOwnerPage.goto(path);
    const inherited = await createBoard(
      otherOwnerPage,
      `Lifecycle archived ${randomUUID()}`
    );
    const sql = createSqlClient({ url: run.libsqlOrigin });
    try {
      const ids = [board, inherited].map((value) => value.split("/").at(-1)!);
      const memberId = (
        await sql.execute({
          sql: "SELECT id FROM user WHERE email = ?",
          args: [member.email],
        })
      ).rows[0].id;
      const deletingOwnerId = (
        await sql.execute({
          sql: "SELECT id FROM user WHERE email = ?",
          args: [deletingOwner.email],
        })
      ).rows[0].id;
      expect(
        (
          await sql.execute({
            sql: "SELECT user_id, role FROM member WHERE board_id = ? AND user_id = ?",
            args: [ids[1], deletingOwnerId],
          })
        ).rows
      ).toHaveLength(0);
      await sql.execute({
        sql: "UPDATE board SET state = ? WHERE id = ?",
        args: [BoardState.archived, ids[1]],
      });
      await page.goto(`${path}?view=settings`);
      await page.setViewportSize({ width: 390, height: 520 });
      await page
        .getByRole("button", { name: "Delete team", exact: true })
        .click();
      const dialog = page.getByRole("dialog");
      await expect(dialog).toContainText("2 boards: 1 active, 1 archived.");
      for (const key of ["Tab", "Shift+Tab"]) {
        for (let index = 0; index < 10; index++) {
          await page.keyboard.press(key);
          expect(
            await dialog.evaluate((node) =>
              node.contains(document.activeElement)
            )
          ).toBe(true);
        }
      }
      const keep = dialog.getByRole("radio", {
        name: /Keep boards as personal boards/,
      });
      const remove = dialog.getByRole("radio", {
        name: /Permanently delete boards/,
      });
      await keep.focus();
      await page.keyboard.press("Space");
      await page.keyboard.press("ArrowDown");
      await expect(remove).toBeChecked();
      await dialog
        .getByLabel(`Type ${name} to confirm`, { exact: true })
        .fill(name);
      // A concurrent rename must travel through the real production Server Action boundary.
      await sql.execute({
        sql: "UPDATE team SET name = ? WHERE id = ?",
        args: [`${name} new`, teamId],
      });
      await dialog
        .getByRole("button", { name: "Delete team and boards", exact: true })
        .click();
      await expect(
        dialog
          .getByRole("alert")
          .filter({ hasText: "team name does not match" })
      ).toBeVisible();
      await expect(remove).toBeChecked();
      await expect(
        dialog.getByLabel(`Type ${name} to confirm`, { exact: true })
      ).toHaveValue(name);
      await sql.execute({
        sql: "UPDATE team SET name = ? WHERE id = ?",
        args: [name, teamId],
      });
      await sql.execute({
        sql: "UPDATE board SET team_id = NULL, visibility = 'private' WHERE id = ?",
        args: [ids[1]],
      });
      await dialog
        .getByRole("button", { name: "Delete team and boards", exact: true })
        .click();
      await expect(
        dialog.getByRole("alert").filter({ hasText: "boards have changed" })
      ).toBeVisible();
      await expect(remove).toBeChecked();
      await expect(
        dialog.getByLabel(`Type ${name} to confirm`, { exact: true })
      ).toHaveValue(name);
      await sql.execute({
        sql: "UPDATE board SET team_id = ?, visibility = 'team' WHERE id = ?",
        args: [teamId, ids[1]],
      });
      await dialog.getByRole("button", { name: "Refresh preview" }).click();
      await expect(dialog).toContainText("2 boards: 1 active, 1 archived.");
      if (mode === "personal") await keep.check();
      else await remove.check();
      await page.screenshot({
        path: info.outputPath(`delete-${mode}-mobile.png`),
        mask: [page.getByLabel("New invitation link", { exact: true })],
      });
      const submit = dialog.getByRole("button", {
        name:
          mode === "personal"
            ? "Delete team and keep boards"
            : "Delete team and boards",
        exact: true,
      });
      await submit.focus();
      await page.screenshot({
        path: info.outputPath(`delete-${mode}-mobile-bottom.png`),
        mask: [page.getByLabel("New invitation link", { exact: true })],
      });
      await page.keyboard.press("Enter");
      await expect
        .poll(() => new URL(page.url()).pathname)
        .toBe(mode === "personal" ? "/board" : "/team");
      expect(
        (
          await sql.execute({
            sql: "SELECT id FROM team WHERE id = ?",
            args: [teamId],
          })
        ).rows
      ).toHaveLength(0);
      expect(
        (
          await sql.execute({
            sql: "SELECT id FROM team_member WHERE team_id = ?",
            args: [teamId],
          })
        ).rows
      ).toHaveLength(0);
      expect(
        (
          await sql.execute({
            sql: "SELECT id FROM team_invitation WHERE team_id = ?",
            args: [teamId],
          })
        ).rows
      ).toHaveLength(0);
      const boards = (
        await sql.execute({
          sql: "SELECT id, visibility, team_id, state FROM board WHERE id IN (?, ?) ORDER BY state",
          args: ids,
        })
      ).rows;
      if (mode === "personal") {
        expect(
          (
            await sql.execute({
              sql: "SELECT id FROM links WHERE board_id IN (?, ?)",
              args: ids,
            })
          ).rows
        ).toHaveLength(1);
        expect(
          boards.map(({ visibility, team_id, state }) => ({
            visibility,
            team_id,
            state,
          }))
        ).toEqual([
          { visibility: "private", team_id: null, state: BoardState.active },
          { visibility: "private", team_id: null, state: BoardState.archived },
        ]);
        expect(
          (
            await sql.execute({
              sql: "SELECT role FROM member WHERE board_id = ? AND user_id = ?",
              args: [ids[0], memberId],
            })
          ).rows
        ).toEqual([{ role: Role.member }]);
        expect(
          (
            await sql.execute({
              sql: "SELECT board_id, user_id, role FROM member WHERE board_id IN (?, ?) AND user_id = ? ORDER BY board_id",
              args: [...ids, deletingOwnerId],
            })
          ).rows
        ).toEqual(
          ids.toSorted().map((boardId) => ({
            board_id: boardId,
            user_id: deletingOwnerId,
            role: Role.owner,
          }))
        );
        await memberPage.goto(board);
        await expect(
          memberPage.getByText(content, { exact: true })
        ).toBeVisible();
        await expect(
          memberPage
            .getByRole("button", { name: "Add a card", exact: true })
            .first()
        ).toBeVisible();
      } else {
        expect(boards).toHaveLength(0);
        expect(
          (
            await sql.execute({
              sql: "SELECT id FROM links WHERE board_id IN (?, ?)",
              args: ids,
            })
          ).rows
        ).toHaveLength(0);
        expect(
          (
            await sql.execute({
              sql: "SELECT id FROM post WHERE board_id IN (?, ?)",
              args: ids,
            })
          ).rows
        ).toHaveLength(0);
        expect(
          (
            await sql.execute({
              sql: "SELECT id FROM member WHERE board_id IN (?, ?)",
              args: ids,
            })
          ).rows
        ).toHaveLength(0);
      }
      await memberPage.goto(inherited);
      await expect(
        memberPage.getByRole("button", { name: "Add a card", exact: true })
      ).toHaveCount(0);
      await expect
        .poll(() => new URL(memberPage.url()).pathname)
        .toBe("/board");
    } finally {
      sql.close();
    }
  });
}
