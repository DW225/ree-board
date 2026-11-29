import { teamData } from "@/lib/utils/teamResult";
import * as schema from "@/db/schema";
import { pushSQLiteSchema } from "drizzle-kit/api";
import type * as TestDatabase from "@/tests/helpers/database";
import { verifySession } from "@/lib/dal";
import { db } from "@/lib/db/client";
import type { User } from "@/lib/types/user";
import { fetchTeamMembers, fetchTeams, getTeamRole } from "@/lib/db/team";
import * as actions from "./action";

jest.mock("@/lib/db/client", () =>
  jest
    .requireActual<typeof TestDatabase>("@/tests/helpers/database")
    .createTestDatabase()
);
jest.mock("@/lib/dal", () => ({ verifySession: jest.fn() }));
jest.mock("@/lib/utils/logger", () => ({ logger: { debug: jest.fn() } }));
jest.mock("nanoid", () => ({ nanoid: () => crypto.randomUUID() }));

const client = db.$client;

it("preserves the authentication redirect before CRUD reaches the database", async () => {
  const redirect = Object.assign(new Error("NEXT_REDIRECT"), {
    digest: "NEXT_REDIRECT;replace;/;307;",
  });
  jest.mocked(verifySession).mockRejectedValueOnce(redirect);
  const transaction = jest.spyOn(db, "transaction");
  await expect(
    actions.createTeamAction({ name: "No authenticated write" })
  ).rejects.toBe(redirect);
  expect(transaction).not.toHaveBeenCalled();
});

it("returns safe last-owner feedback through the server action contract", async () => {
  expect(await actions.leaveTeamAction({ teamId: "team" })).toEqual({
    success: false,
    error: "last_owner",
  });
});
const state = async () =>
  (await client.execute("SELECT * FROM team_member ORDER BY id")).rows;
function session(userId: User["id"] = "actor", isGuest = false) {
  jest
    .mocked(verifySession)
    .mockResolvedValue({ isAuth: true, userId, supabaseId: userId, isGuest });
}

beforeAll(async () => {
  const setup = await pushSQLiteSchema(schema, db);
  await setup.apply();
  await client.execute("PRAGMA foreign_keys = ON");
  for (const id of ["actor", "alpha", "beta", "outsider", "guest"]) {
    await db.insert(schema.userTable).values({
      id,
      name: id,
      email: `${id}@example.com`,
      supabase_id: id,
      isGuest: id === "guest",
    });
  }
  await db
    .insert(schema.boardTable)
    .values({ id: "board", title: "Board", state: 0 });
  await db
    .insert(schema.memberTable)
    .values({ id: "direct", boardId: "board", userId: "beta", role: 1 });
});
beforeEach(async () => {
  session();
  await client.executeMultiple(`
    UPDATE user SET is_guest = CASE WHEN id = 'guest' THEN 1 ELSE 0 END;
    DELETE FROM team_member; DELETE FROM team;
    INSERT INTO team (id,name) VALUES ('team','Product'), ('other','Other');
    INSERT INTO team_member (id,team_id,user_id,role) VALUES
      ('actor-team','team','actor','owner'), ('beta-team','team','beta','member'),
      ('outsider-other','other','outsider','owner');
  `);
});
afterEach(() => jest.restoreAllMocks());

it("creates a normalized team and its owner together, with duplicate names allowed", async () => {
  const created = teamData(
    await actions.createTeamAction({ name: "  Product  " })
  );
  expect(created.id).toBeTruthy();
  expect(await fetchTeams("actor")).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        id: created.id,
        name: "Product",
        role: "owner",
      }),
    ])
  );
  expect(await fetchTeamMembers(created.id)).toEqual([
    expect.objectContaining({
      userId: "actor",
      username: "actor",
      role: "owner",
    }),
  ]);
  expect(await getTeamRole("actor", created.id)).toBe("owner");
  expect(await getTeamRole("outsider", created.id)).toBeNull();
});

it("renames only the selected team and validates names before mutation", async () => {
  teamData(
    await actions.renameTeamAction({ teamId: " team ", name: "  New name " })
  );
  expect(
    (await client.execute("SELECT name FROM team WHERE id = 'team'")).rows[0]
      .name
  ).toBe("New name");
  for (const name of [" ", "x".repeat(101), 12]) {
    await expect(
      actions.renameTeamAction({ teamId: "team", name })
    ).resolves.toMatchObject({ success: false, error: "invalid_input" });
    await expect(actions.createTeamAction({ name })).resolves.toMatchObject({
      success: false,
      error: "invalid_input",
    });
  }
  expect(
    (await client.execute("SELECT name FROM team WHERE id = 'team'")).rows[0]
      .name
  ).toBe("New name");
  expect((await client.execute("SELECT * FROM team")).rows).toHaveLength(2);
});

it("finds only an exact registered account and returns no email", async () => {
  expect(
    teamData(
      await actions.findTeamUserAction({
        teamId: "team",
        email: " beta@example.com ",
      })
    )
  ).toEqual({ id: "beta", name: "beta" });
  expect(
    teamData(
      await actions.findTeamUserAction({
        teamId: "team",
        email: "BETA@example.com",
      })
    )
  ).toEqual({ id: "beta", name: "beta" });
  for (const email of [
    "bet@example.com",
    "guest@example.com",
    "missing@example.com",
  ]) {
    expect(
      teamData(await actions.findTeamUserAction({ teamId: "team", email }))
    ).toBeNull();
  }
  await expect(
    actions.findTeamUserAction({ teamId: "team", email: "%" })
  ).resolves.toMatchObject({ success: false, error: "invalid_input" });
});

it("adds Member, rejects duplicate or guest targets, and changes only the team grant", async () => {
  teamData(
    await actions.addTeamMemberAction({ teamId: "team", userId: "alpha" })
  );
  expect(await getTeamRole("alpha", "team")).toBe("member");
  const before = await state();
  await expect(
    actions.addTeamMemberAction({ teamId: "team", userId: "alpha" })
  ).resolves.toMatchObject({ success: false, error: "already_member" });
  await expect(
    actions.addTeamMemberAction({ teamId: "team", userId: "guest" })
  ).resolves.toMatchObject({ success: false, error: "registered_required" });
  await expect(
    actions.addTeamMemberAction({ teamId: "team", userId: "missing" })
  ).resolves.toMatchObject({ success: false, error: "registered_required" });
  await expect(
    actions.addTeamMemberAction({
      teamId: "team",
      userId: "alpha",
      role: "owner",
    })
  ).resolves.toMatchObject({ success: false, error: "invalid_input" });
  expect(await state()).toEqual(before);
  teamData(
    await actions.removeTeamMemberAction({ teamId: "team", userId: "beta" })
  );
  expect(await getTeamRole("beta", "team")).toBeNull();
  expect(
    (await client.execute("SELECT * FROM member WHERE id = 'direct'")).rows
  ).toHaveLength(1);
});

it("updates roles and lets a Member leave", async () => {
  teamData(
    await actions.updateTeamMemberRoleAction({
      teamId: "team",
      userId: "beta",
      role: "owner",
    })
  );
  expect(await getTeamRole("beta", "team")).toBe("owner");
  teamData(
    await actions.updateTeamMemberRoleAction({
      teamId: "team",
      userId: "beta",
      role: "member",
    })
  );
  expect(await getTeamRole("beta", "team")).toBe("member");
  session("beta");
  teamData(await actions.leaveTeamAction({ teamId: "team" }));
  expect(await getTeamRole("beta", "team")).toBeNull();
});

const ownerOperations = [
  () => actions.renameTeamAction({ teamId: "other", name: "Denied" }),
  () =>
    actions.findTeamUserAction({ teamId: "other", email: "alpha@example.com" }),
  () => actions.addTeamMemberAction({ teamId: "other", userId: "alpha" }),
  () =>
    actions.updateTeamMemberRoleAction({
      teamId: "other",
      userId: "outsider",
      role: "member",
    }),
  () => actions.removeTeamMemberAction({ teamId: "other", userId: "outsider" }),
];
it.each(ownerOperations)(
  "rejects cross-team owner authority without changing rows",
  async (operation) => {
    const before = await state();
    await expect(operation()).resolves.toMatchObject({
      success: false,
      error: "owner_required",
    });
    expect(await state()).toEqual(before);
    expect(
      (await client.execute("SELECT name FROM team WHERE id = 'other'")).rows[0]
        .name
    ).toBe("Other");
  }
);

it("rejects a target from another team and an absent membership without changing rows", async () => {
  const before = await state();
  await expect(
    actions.updateTeamMemberRoleAction({
      teamId: "team",
      userId: "outsider",
      role: "owner",
    })
  ).resolves.toMatchObject({ success: false, error: "member_not_found" });
  await expect(
    actions.removeTeamMemberAction({ teamId: "team", userId: "outsider" })
  ).resolves.toMatchObject({ success: false, error: "member_not_found" });
  await expect(
    actions.leaveTeamAction({ teamId: "other" })
  ).resolves.toMatchObject({ success: false, error: "member_not_found" });
  expect(await state()).toEqual(before);
});

it.each(["session", "local", "legacy-session"])(
  "denies all operations for a %s guest",
  async (kind) => {
    session("actor", kind !== "local");
    await client.execute(
      `UPDATE user SET is_guest = ${kind === "local" ? "1" : kind === "legacy-session" ? "NULL" : "0"} WHERE id = 'actor'`
    );
    const before = await state();
    for (const operation of [
      () => actions.createTeamAction({ name: "Denied" }),
      () => actions.renameTeamAction({ teamId: "team", name: "Denied" }),
      () =>
        actions.findTeamUserAction({
          teamId: "team",
          email: "alpha@example.com",
        }),
      () => actions.addTeamMemberAction({ teamId: "team", userId: "alpha" }),
      () =>
        actions.updateTeamMemberRoleAction({
          teamId: "team",
          userId: "beta",
          role: "owner",
        }),
      () => actions.removeTeamMemberAction({ teamId: "team", userId: "beta" }),
      () => actions.leaveTeamAction({ teamId: "team" }),
    ])
      await expect(operation()).resolves.toMatchObject({
        success: false,
        error: "registered_required",
      });
    expect(await state()).toEqual(before);
    expect((await client.execute("SELECT * FROM team")).rows).toHaveLength(2);
  }
);

it.each(["leave", "remove", "demote"])(
  "keeps one Owner during simultaneous owner %s operations",
  async (operation) => {
    teamData(
      await actions.updateTeamMemberRoleAction({
        teamId: "team",
        userId: "beta",
        role: "owner",
      })
    );
    const depart = (userId: User["id"]) => {
      session(userId);
      if (operation === "leave")
        return actions.leaveTeamAction({ teamId: "team" });
      if (operation === "remove")
        return actions.removeTeamMemberAction({ teamId: "team", userId });
      return actions.updateTeamMemberRoleAction({
        teamId: "team",
        userId,
        role: "member",
      });
    };
    const results = await Promise.allSettled([depart("actor"), depart("beta")]);
    expect(
      results.filter(
        (result) => result.status === "fulfilled" && result.value.success
      )
    ).toHaveLength(1);
    for (const [index, result] of results.entries()) {
      expect(result.status).toBe("fulfilled");
      if (result.status !== "fulfilled" || result.value.success) continue;
      // Local SQLite can reject the first attempt for contention; the retry must reach the owner guard.
      expect(["last_owner", "internal"]).toContain(result.value.error);
      expect(await depart(index === 0 ? "actor" : "beta")).toEqual({
        success: false,
        error: "last_owner",
      });
    }
    expect(
      (await state()).filter(
        (row) => row.team_id === "team" && row.role === "owner"
      )
    ).toHaveLength(1);
  }
);

it.each(["leave", "remove", "demote"])(
  "rejects a sole Owner %s without changing rows",
  async (operation) => {
    const before = await state();
    const result =
      operation === "leave"
        ? actions.leaveTeamAction({ teamId: "team" })
        : operation === "remove"
          ? actions.removeTeamMemberAction({ teamId: "team", userId: "actor" })
          : actions.updateTeamMemberRoleAction({
              teamId: "team",
              userId: "actor",
              role: "member",
            });
    await expect(result).resolves.toMatchObject({
      success: false,
      error: "last_owner",
    });
    expect(await state()).toEqual(before);
  }
);

it("rechecks owner authority after authentication and before the write", async () => {
  teamData(
    await actions.updateTeamMemberRoleAction({
      teamId: "team",
      userId: "beta",
      role: "owner",
    })
  );
  const transaction = db.transaction.bind(db);
  jest
    .spyOn(db, "transaction")
    .mockImplementationOnce(async (callback, config) => {
      session("beta");
      teamData(
        await actions.updateTeamMemberRoleAction({
          teamId: "team",
          userId: "actor",
          role: "member",
        })
      );
      return transaction(callback, config);
    });
  await expect(
    actions.renameTeamAction({ teamId: "team", name: "Denied" })
  ).resolves.toMatchObject({ success: false, error: "owner_required" });
  expect(await getTeamRole("actor", "team")).toBe("member");
  expect(
    (await client.execute("SELECT name FROM team WHERE id = 'team'")).rows[0]
      .name
  ).toBe("Product");
});

it("rechecks account state inside the transaction", async () => {
  const transaction = db.transaction.bind(db);
  jest
    .spyOn(db, "transaction")
    .mockImplementationOnce(async (callback, config) => {
      await client.execute("UPDATE user SET is_guest = 1 WHERE id = 'actor'");
      return transaction(callback, config);
    });
  const before = await state();
  await expect(
    actions.addTeamMemberAction({ teamId: "team", userId: "alpha" })
  ).resolves.toMatchObject({ success: false, error: "registered_required" });
  expect(await state()).toEqual(before);
});

it("lists only teams owned by the verified registered caller", async () => {
  expect(teamData(await actions.getOwnedTeamsAction())).toEqual([
    expect.objectContaining({ id: "team", role: "owner" }),
  ]);
  session("beta");
  expect(teamData(await actions.getOwnedTeamsAction())).toEqual([]);
  session("actor", true);
  await expect(actions.getOwnedTeamsAction()).resolves.toMatchObject({
    success: false,
    error: "registered_required",
  });
  session("actor");
  await client.execute("UPDATE user SET is_guest = 1 WHERE id = 'actor'");
  await expect(actions.getOwnedTeamsAction()).resolves.toMatchObject({
    success: false,
    error: "registered_required",
  });
});

it.each(["add", "role"])(
  "rechecks a target account before the %s write",
  async (operation) => {
    const target = operation === "add" ? "alpha" : "beta";
    const transaction = db.transaction.bind(db);
    jest
      .spyOn(db, "transaction")
      .mockImplementationOnce(async (callback, config) => {
        await client.execute({
          sql: "UPDATE user SET is_guest = 1 WHERE id = ?",
          args: [target],
        });
        return transaction(callback, config);
      });
    const before = await state();
    const result =
      operation === "add"
        ? await actions.addTeamMemberAction({ teamId: "team", userId: target })
        : await actions.updateTeamMemberRoleAction({
            teamId: "team",
            userId: target,
            role: "owner",
          });
    expect(result).toEqual({ success: false, error: "registered_required" });
    expect(await state()).toEqual(before);
  }
);

it("rolls back team creation if the owner insert fails and hides internal details", async () => {
  await client.execute(
    "CREATE TRIGGER reject_team_owner BEFORE INSERT ON team_member BEGIN SELECT RAISE(ABORT, 'private database diagnostic'); END"
  );
  try {
    const before = (await client.execute("SELECT * FROM team ORDER BY id"))
      .rows;
    expect(await actions.createTeamAction({ name: "Must roll back" })).toEqual({
      success: false,
      error: "internal",
    });
    expect(
      (await client.execute("SELECT * FROM team ORDER BY id")).rows
    ).toEqual(before);
    expect(
      (await state()).filter((row) => row.team_id === "team")
    ).toHaveLength(2);
  } finally {
    await client.execute("DROP TRIGGER reject_team_owner");
  }
});
