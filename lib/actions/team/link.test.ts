import { teamData } from "@/lib/utils/teamResult";
import * as schema from "@/db/schema";
import { pushSQLiteSchema } from "drizzle-kit/api";
import type * as TestDatabase from "@/tests/helpers/database";
import { createHash } from "node:crypto";
import { verifySession } from "@/lib/dal";
import { db } from "@/lib/db/client";
import { getTeamInvitePreview } from "@/lib/db/teamLink";
import type { CreatedTeamLink } from "@/lib/types/team";
import type { User } from "@/lib/types/user";
import * as actions from "./link";

jest.mock("server-only", () => ({}), { virtual: true });
jest.mock("@/lib/db/client", () =>
  jest
    .requireActual<typeof TestDatabase>("@/tests/helpers/database")
    .createTestDatabase()
);
jest.mock("@/lib/dal", () => ({ verifySession: jest.fn() }));
jest.mock("@/lib/utils/logger", () => ({ logger: { debug: jest.fn() } }));
jest.mock("next/headers", () => ({
  headers: async () => new Headers({ origin: "https://board.example.invalid" }),
}));
jest.mock("nanoid", () => {
  let sequence = 0;
  return {
    nanoid: (size?: number) =>
      size === 24 ? String(++sequence).padStart(24, "_") : crypto.randomUUID(),
  };
});
const client = db.$client;

it("preserves the authentication redirect before Join reaches the database", async () => {
  const redirect = Object.assign(new Error("NEXT_REDIRECT"), {
    digest: "NEXT_REDIRECT;replace;/;307;",
  });
  jest.mocked(verifySession).mockRejectedValueOnce(redirect);
  const transaction = jest.spyOn(db, "transaction");
  await expect(actions.joinTeamAction({ token: "p".repeat(24) })).rejects.toBe(
    redirect
  );
  expect(transaction).not.toHaveBeenCalled();
});

it("returns safe expired-invitation feedback through the action contract", async () => {
  expect(await actions.joinTeamAction({ token: "x".repeat(24) })).toEqual({
    success: false,
    error: "invalid_invitation",
  });
});
const now = Date.UTC(2030, 0, 1);
const tokenOf = (created: CreatedTeamLink) => created.url.split("/").at(-1)!;
const members = async () =>
  (await client.execute("SELECT * FROM team_member ORDER BY id")).rows;
const links = async () =>
  (await client.execute("SELECT * FROM team_invitation ORDER BY id")).rows;
function session(userId: User["id"] = "actor", isGuest = false) {
  jest
    .mocked(verifySession)
    .mockResolvedValue({ isAuth: true, userId, supabaseId: userId, isGuest });
}
beforeAll(async () => {
  const setup = await pushSQLiteSchema(schema, db);
  await setup.apply();
  await client.execute("PRAGMA foreign_keys = ON");
  for (const id of ["actor", "alpha", "beta"])
    await db.insert(schema.userTable).values({
      id,
      name: id,
      email: `${id}@example.invalid`,
      supabase_id: id,
    });
});
beforeEach(async () => {
  jest.spyOn(Date, "now").mockReturnValue(now);
  session();
  await client.executeMultiple(`
    DELETE FROM team; UPDATE user SET is_guest = 0;
    INSERT INTO team(id,name) VALUES ('team','Product'), ('other','Other');
    INSERT INTO team_member(id,team_id,user_id,role) VALUES ('actor-team','team','actor','owner'), ('actor-other','other','actor','owner');
  `);
});
afterEach(() => jest.restoreAllMocks());

it.each([0, 1, 24, 168, 720])(
  "stores supported expiry %s with only a SHA-256 token hash",
  async (expirationHours) => {
    const created = teamData(
      await actions.createTeamLinkAction({
        teamId: "team",
        expirationHours,
      })
    );
    const token = tokenOf(created);
    expect(token.length === 24).toBe(true);
    const stored = await links();
    expect(stored).toHaveLength(1);
    expect(
      stored[0].token_hash === createHash("sha256").update(token).digest("hex")
    ).toBe(true);
    expect(Object.keys(stored[0])).not.toContain("token");
    expect(created.link.expiresAt?.getTime() ?? null).toBe(
      expirationHours === 0 ? null : now + expirationHours * 3_600_000
    );
    const listed = teamData(
      await actions.listTeamLinksAction({ teamId: "team" })
    );
    expect(listed).toEqual([created.link]);
    expect(Object.keys(listed[0]).sort()).toEqual([
      "createdAt",
      "creatorName",
      "expiresAt",
      "id",
      "teamId",
    ]);
    expect(created.link.creatorName).toBe("actor");
  }
);

it.each([-1, 2, "24", null])(
  "rejects unsupported expiry %j without storing a link",
  async (expirationHours) => {
    await expect(
      actions.createTeamLinkAction({ teamId: "team", expirationHours })
    ).resolves.toMatchObject({ success: false, error: "invalid_input" });
    expect(await links()).toEqual([]);
  }
);

it("previews only minimal team metadata without writing a membership", async () => {
  const created = teamData(
    await actions.createTeamLinkAction({
      teamId: "team",
      expirationHours: 0,
    })
  );
  const before = await members();
  expect(await getTeamInvitePreview(tokenOf(created))).toEqual({
    teamId: "team",
    teamName: "Product",
  });
  expect(
    await getTeamInvitePreview((await links())[0].token_hash as string)
  ).toBeNull();
  expect(await getTeamInvitePreview("invalid")).toBeNull();
  expect(await members()).toEqual(before);
});

it("reuses a Never link across accounts, joins repeatedly, and preserves an existing Owner role", async () => {
  const created = teamData(
    await actions.createTeamLinkAction({
      teamId: "team",
      expirationHours: 0,
    })
  );
  const token = tokenOf(created);
  expect(teamData(await actions.joinTeamAction({ token }))).toEqual({
    teamId: "team",
    alreadyMember: true,
  });
  for (const userId of ["alpha", "beta"]) {
    session(userId);
    expect(teamData(await actions.joinTeamAction({ token }))).toEqual({
      teamId: "team",
      alreadyMember: false,
    });
    expect(teamData(await actions.joinTeamAction({ token }))).toEqual({
      teamId: "team",
      alreadyMember: true,
    });
  }
  expect(
    (await members())
      .filter((row) => row.team_id === "team")
      .map(({ user_id, role }) => ({ user_id, role }))
      .sort((a, b) => String(a.user_id).localeCompare(String(b.user_id)))
  ).toEqual([
    { user_id: "actor", role: "owner" },
    { user_id: "alpha", role: "member" },
    { user_id: "beta", role: "member" },
  ]);
});

it("keeps one membership during concurrent joins and permits a retry after contention", async () => {
  const created = teamData(
    await actions.createTeamLinkAction({
      teamId: "team",
      expirationHours: 0,
    })
  );
  session("alpha");
  const results = await Promise.allSettled([
    actions.joinTeamAction({ token: tokenOf(created) }),
    actions.joinTeamAction({ token: tokenOf(created) }),
  ]);
  expect(
    results.some(
      (result) =>
        result.status === "fulfilled" &&
        result.value.success &&
        !result.value.data.alreadyMember
    )
  ).toBe(true);
  expect(results.every((result) => result.status === "fulfilled")).toBe(true);
  expect(
    teamData(await actions.joinTeamAction({ token: tokenOf(created) }))
  ).toEqual({
    teamId: "team",
    alreadyMember: true,
  });
  expect(
    (await members()).filter((row) => row.user_id === "alpha")
  ).toHaveLength(1);
  expect((await members()).find((row) => row.user_id === "alpha")?.role).toBe(
    "member"
  );
});

it("expires exactly at the current instant", async () => {
  const created = teamData(
    await actions.createTeamLinkAction({
      teamId: "team",
      expirationHours: 1,
    })
  );
  jest.mocked(Date.now).mockReturnValue(now + 3_600_000);
  expect(await getTeamInvitePreview(tokenOf(created))).toBeNull();
  session("alpha");
  const before = await members();
  await expect(
    actions.joinTeamAction({ token: tokenOf(created) })
  ).resolves.toMatchObject({ success: false, error: "invalid_invitation" });
  expect(await members()).toEqual(before);
});

it("scopes revocation to the selected team", async () => {
  const created = teamData(
    await actions.createTeamLinkAction({
      teamId: "team",
      expirationHours: 0,
    })
  );
  const before = await links();
  await expect(
    actions.revokeTeamLinkAction({ teamId: "other", linkId: created.link.id })
  ).resolves.toMatchObject({ success: false, error: "link_not_found" });
  expect(await links()).toEqual(before);
  teamData(
    await actions.revokeTeamLinkAction({
      teamId: "team",
      linkId: created.link.id,
    })
  );
  expect(
    teamData(await actions.listTeamLinksAction({ teamId: "team" }))
  ).toEqual([]);
});

it.each(["revoked", "deleted"])(
  "rejects a %s link after it was previewed during sign-in",
  async (operation) => {
    const created = teamData(
      await actions.createTeamLinkAction({
        teamId: "team",
        expirationHours: 0,
      })
    );
    const token = tokenOf(created);
    expect(await getTeamInvitePreview(token)).not.toBeNull();
    if (operation === "revoked")
      teamData(
        await actions.revokeTeamLinkAction({
          teamId: "team",
          linkId: created.link.id,
        })
      );
    else await client.execute("DELETE FROM team WHERE id = 'team'");
    session("alpha");
    const before = await members();
    expect(await getTeamInvitePreview(token)).toBeNull();
    await expect(actions.joinTeamAction({ token })).resolves.toMatchObject({
      success: false,
      error: "invalid_invitation",
    });
    expect(await members()).toEqual(before);
  }
);

it("rechecks revocation before joining inside the write transaction", async () => {
  const created = teamData(
    await actions.createTeamLinkAction({
      teamId: "team",
      expirationHours: 0,
    })
  );
  session("alpha");
  const transaction = db.transaction.bind(db);
  jest
    .spyOn(db, "transaction")
    .mockImplementationOnce(async (callback, config) => {
      await client.execute("DELETE FROM team_invitation");
      return transaction(callback, config);
    });
  const before = await members();
  await expect(
    actions.joinTeamAction({ token: tokenOf(created) })
  ).resolves.toMatchObject({ success: false, error: "invalid_invitation" });
  expect(await members()).toEqual(before);
});

it.each(["session", "local", "legacy-session"])(
  "rejects a %s guest on all link actions",
  async (kind) => {
    const created = teamData(
      await actions.createTeamLinkAction({
        teamId: "team",
        expirationHours: 0,
      })
    );
    session("actor", kind !== "local");
    await client.execute(
      `UPDATE user SET is_guest = ${kind === "local" ? "1" : kind === "legacy-session" ? "NULL" : "0"} WHERE id = 'actor'`
    );
    const beforeLinks = await links();
    const beforeMembers = await members();
    for (const action of [
      () =>
        actions.createTeamLinkAction({ teamId: "team", expirationHours: 0 }),
      () => actions.listTeamLinksAction({ teamId: "team" }),
      () =>
        actions.revokeTeamLinkAction({
          teamId: "team",
          linkId: created.link.id,
        }),
      () => actions.joinTeamAction({ token: tokenOf(created) }),
    ])
      await expect(action()).resolves.toMatchObject({
        success: false,
        error: "registered_required",
      });
    expect(await links()).toEqual(beforeLinks);
    expect(await members()).toEqual(beforeMembers);
  }
);

it("rejects link management by a non-Owner", async () => {
  const created = teamData(
    await actions.createTeamLinkAction({
      teamId: "team",
      expirationHours: 0,
    })
  );
  session("alpha");
  for (const action of [
    () => actions.createTeamLinkAction({ teamId: "team", expirationHours: 0 }),
    () => actions.listTeamLinksAction({ teamId: "team" }),
    () =>
      actions.revokeTeamLinkAction({ teamId: "team", linkId: created.link.id }),
  ])
    await expect(action()).resolves.toMatchObject({
      success: false,
      error: "owner_required",
    });
  expect(await links()).toHaveLength(1);
});
