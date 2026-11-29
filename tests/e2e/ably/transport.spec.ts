import { randomUUID } from "node:crypto";
import { ErrorInfo, Realtime } from "ably";
import type { TokenRequest } from "ably";
import { z } from "zod";
import { test, expect } from "../local/fixtures";
import {
  signUp,
  createBoard,
  createTeam,
  teamInvitation,
} from "../local/helpers";

const requestSchema = z.object({
  keyName: z.string(),
  clientId: z.string(),
  ttl: z.number(),
  timestamp: z.number(),
  nonce: z.string(),
  mac: z.string(),
  capability: z.string(),
});

async function expectAuthorizationFailureAtExpiry(
  client: Realtime,
  expires: number
) {
  // Use Ably's clock and retain the client until its issued token has expired.
  await expect
    .poll(() => client.time(), { timeout: 75_000, intervals: [1_000, 5_000] })
    .toBeGreaterThanOrEqual(expires);
  await expect
    .poll(() => client.connection.state, { timeout: 15_000 })
    .toBe("failed");
  const reason = client.connection.errorReason;
  expect({
    code: reason?.code,
    statusCode: reason?.statusCode,
    causeCode: reason?.cause?.code,
    causeStatusCode: reason?.cause?.statusCode,
  }).toEqual({
    code: 80019,
    statusCode: 403,
    causeCode: 40300,
    causeStatusCode: 403,
  });
}

test("real Ably inherited team access is subscribe-only and ends at issued-token expiry", async ({
  page,
  sessions,
}) => {
  test.setTimeout(180_000);
  await signUp(page);
  const teamPath = await createTeam(page, `Ably inherited ${randomUUID()}`);
  const invitation = await teamInvitation(page, teamPath);
  const memberPage = await (await sessions()).newPage();
  const member = await signUp(memberPage);
  await memberPage.goto(invitation);
  await memberPage
    .getByRole("button", { name: "Join team", exact: true })
    .click();
  await expect.poll(() => new URL(memberPage.url()).pathname).toBe(teamPath);
  await page.goto(teamPath);
  const board = await createBoard(page, `Inherited transport ${randomUUID()}`);
  const boardId = board.split("/").at(-1)!;
  const other = await createTeam(page, `Other Ably team ${randomUUID()}`);
  const otherBoard = await createBoard(
    page,
    `Cross-team transport ${randomUUID()}`
  );
  const otherBoardId = otherBoard.split("/").at(-1)!;
  expect(other).not.toBe(teamPath);
  await memberPage.goto(board);
  async function token(): Promise<TokenRequest> {
    const response = await memberPage.context().request.post("/api/ably/token");
    if (response.status() === 403)
      throw new ErrorInfo("Inherited token request denied", 40300, 403);
    if (!response.ok()) throw new Error("Inherited token request failed");
    const value = requestSchema.parse(await response.json());
    expect(value.keyName).toBe(process.env.ABLY_E2E_KEY_ID);
    expect(value.ttl).toBe(60_000);
    expect(JSON.parse(value.capability)).toEqual({
      [`board:${boardId}`]: ["subscribe"],
    });
    return value;
  }
  const client = new Realtime({
    autoConnect: false,
    logLevel: 0,
    authCallback: (_, callback) => {
      token().then(
        (value) => callback(null, value),
        (error: unknown) =>
          callback(
            error instanceof ErrorInfo
              ? error
              : "Inherited token request failed",
            null
          )
      );
    },
  });
  try {
    client.connect();
    const channel = client.channels.get(`board:${boardId}`);
    await channel.attach();
    await expect(channel.publish("untrusted", "denied")).rejects.toBeDefined();
    await expect(
      client.channels.get(`board:${otherBoardId}`).attach()
    ).rejects.toBeDefined();
    const renewed = await client.auth.authorize();
    expect(JSON.parse(renewed.capability!)).toEqual({
      [`board:${boardId}`]: ["subscribe"],
    });
    await page.goto(`${teamPath}?view=members`);
    await page
      .getByRole("button", { name: `Remove ${member.name}`, exact: true })
      .last()
      .click();
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Confirm removal" })
      .click();
    await expect(page.getByRole("dialog")).toBeHidden();
    expect(
      (await memberPage.context().request.post("/api/ably/token")).status()
    ).toBe(403);
    await expectAuthorizationFailureAtExpiry(client, renewed.expires);
  } finally {
    client.close();
  }
});

test("real Ably tokens restrict capabilities and renew membership on reconnect", async ({
  page,
  sessions,
}) => {
  await signUp(page);
  const memberContext = await sessions();
  const memberPage = await memberContext.newPage();
  const member = await signUp(memberPage);
  const boardPath = await createBoard(page, `Ably test ${randomUUID()}`);
  const boardId = boardPath.split("/").at(-1)!;
  expect((await memberContext.request.post("/api/ably/token")).status()).toBe(
    403
  );
  await page.getByRole("button", { name: "View board members" }).click();
  await page.getByPlaceholder("name@example.com").fill(member.email);
  await page.getByRole("button", { name: "Invite", exact: true }).click();
  await expect(page.getByText("Member invited successfully.")).toBeVisible();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Close", exact: true })
    .first()
    .click();
  await memberPage.goto(boardPath);

  async function token(): Promise<TokenRequest> {
    const response = await memberContext.request.post("/api/ably/token");
    if (response.status() === 403)
      throw new ErrorInfo("Local token route denied access", 40300, 403);
    if (!response.ok()) throw new Error("Local token request failed");
    const request = requestSchema.parse(await response.json());
    expect(request.keyName).toBe(process.env.ABLY_E2E_KEY_ID);
    expect(request.ttl).toBe(60_000);
    expect(JSON.parse(request.capability)).toEqual({
      [`board:${boardId}`]: ["subscribe"],
    });
    return request;
  }
  const client = new Realtime({
    authCallback: (_, callback) => {
      token().then(
        (value) => callback(null, value),
        (error: unknown) =>
          callback(
            error instanceof ErrorInfo ? error : "Token request failed",
            null
          )
      );
    },
    autoConnect: false,
    logLevel: 0,
  });
  const channel = client.channels.get(`board:${boardId}`);
  const received: string[] = [];
  try {
    client.connect();
    await channel.subscribe((message) => received.push(String(message.data)));
    await channel.attach();
    await expect(channel.publish("untrusted", "denied")).rejects.toBeDefined();
    await expect(
      client.channels.get(`board:${randomUUID()}`).attach()
    ).rejects.toBeDefined();

    const content = `Real Ably delivery ${randomUUID()}`;
    await page
      .getByRole("button", { name: "Add a card", exact: true })
      .first()
      .click();
    await page.getByPlaceholder("What went well this sprint?").fill(content);
    await page.getByRole("button", { name: "Add card", exact: true }).click();
    await expect
      .poll(() => received.filter((value) => value.includes(content)))
      .toHaveLength(1);
    await expect(memberPage.getByText(content, { exact: true })).toHaveCount(1);
    const renewed = await client.auth.authorize();
    expect(JSON.parse(renewed.capability!)).toEqual({
      [`board:${boardId}`]: ["subscribe"],
    });
    client.connection.close();
    await expect.poll(() => client.connection.state).toBe("closed");
    client.connect();
    await channel.attach();
    const after = `After reconnect ${randomUUID()}`;
    await page.getByPlaceholder("What went well this sprint?").fill(after);
    await page.getByRole("button", { name: "Add card", exact: true }).click();
    await expect
      .poll(() => received.filter((value) => value.includes(after)))
      .toHaveLength(1);
    const beforeRemoval = await client.auth.authorize();

    await page.getByRole("button", { name: "View board members" }).click();
    await page.getByPlaceholder("Search Members").fill(member.name);
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Remove", exact: true })
      .click();
    await page
      .getByRole("dialog", { name: "Remove Direct Access", exact: true })
      .getByRole("button", { name: "Remove", exact: true })
      .click();
    await expect(page.getByText("Direct board access removed.")).toBeVisible();
    expect((await memberContext.request.post("/api/ably/token")).status()).toBe(
      403
    );
    await expectAuthorizationFailureAtExpiry(client, beforeRemoval.expires);
  } finally {
    client.close();
  }
});
