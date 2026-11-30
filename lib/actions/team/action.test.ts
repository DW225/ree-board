import { teamData } from "@/lib/utils/teamResult";
import * as schema from "@/db/schema";
import type * as TestDatabase from "@/tests/helpers/database";
import {
  beforeTeamTransaction,
  guestSessions,
  initializeTeamDatabase,
  session,
} from "@/tests/helpers/team-fixtures";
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

beforeAll(async () => {
  await initializeTeamDatabase();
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
  () => actions.searchTeamUsersAction({ teamId: "other", query: "alpha" }),
  () => actions.resolveTeamUsersAction({ teamId: "other", list: "alpha" }),
  () => actions.addTeamMembersAction({ teamId: "other", userIds: ["alpha"] }),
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

it.each(guestSessions)(
  "denies all operations for a $kind guest",
  async ({ isGuest, storedGuest }) => {
    session("actor", isGuest);
    await client.execute({
      sql: "UPDATE user SET is_guest = ? WHERE id = 'actor'",
      args: [storedGuest],
    });
    const before = await state();
    for (const operation of [
      () => actions.searchTeamUsersAction({ teamId: "team", query: "alpha" }),
      () => actions.resolveTeamUsersAction({ teamId: "team", list: "alpha" }),
      () =>
        actions.addTeamMembersAction({ teamId: "team", userIds: ["alpha"] }),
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

const ownerDepartures = [
  {
    operation: "leave",
    removeOwner: () => actions.leaveTeamAction({ teamId: "team" }),
  },
  {
    operation: "remove",
    removeOwner: (userId: User["id"]) =>
      actions.removeTeamMemberAction({ teamId: "team", userId }),
  },
  {
    operation: "demote",
    removeOwner: (userId: User["id"]) =>
      actions.updateTeamMemberRoleAction({
        teamId: "team",
        userId,
        role: "member",
      }),
  },
];
it.each(ownerDepartures)(
  "keeps one Owner during simultaneous owner $operation operations",
  async ({ removeOwner }) => {
    teamData(
      await actions.updateTeamMemberRoleAction({
        teamId: "team",
        userId: "beta",
        role: "owner",
      })
    );
    const depart = (userId: User["id"]) => {
      session(userId);
      return removeOwner(userId);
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

it.each(ownerDepartures)(
  "rejects a sole Owner $operation without changing rows",
  async ({ removeOwner }) => {
    const before = await state();
    await expect(removeOwner("actor")).resolves.toMatchObject({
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
  beforeTeamTransaction(async () => {
    session("beta");
    teamData(
      await actions.updateTeamMemberRoleAction({
        teamId: "team",
        userId: "actor",
        role: "member",
      })
    );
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
  beforeTeamTransaction(() =>
    client.execute("UPDATE user SET is_guest = 1 WHERE id = 'actor'")
  );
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

it.each([
  {
    operation: "add",
    target: "alpha",
    write: () =>
      actions.addTeamMemberAction({ teamId: "team", userId: "alpha" }),
  },
  {
    operation: "role",
    target: "beta",
    write: () =>
      actions.updateTeamMemberRoleAction({
        teamId: "team",
        userId: "beta",
        role: "owner",
      }),
  },
])(
  "rechecks a target account before the $operation write",
  async ({ target, write }) => {
    beforeTeamTransaction(() =>
      client.execute({
        sql: "UPDATE user SET is_guest = 1 WHERE id = ?",
        args: [target],
      })
    );
    const before = await state();
    const result = await write();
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

it("searches partial and skipped-letter names, marks members, and keeps emails private", async () => {
  for (const query of ["ALP", "apa"]) {
    expect(
      teamData(await actions.searchTeamUsersAction({ teamId: "team", query }))
    ).toEqual([{ id: "alpha", name: "alpha", alreadyMember: false }]);
  }
  expect(
    teamData(
      await actions.searchTeamUsersAction({
        teamId: "team",
        query: "BETA@example.com",
      })
    )
  ).toEqual([{ id: "beta", name: "beta", alreadyMember: true }]);
  for (const query of ["guest", "bet@example", "%%%", "___"]) {
    expect(
      teamData(await actions.searchTeamUsersAction({ teamId: "team", query }))
    ).toEqual([]);
  }
});

it("resolves pasted names and emails without guessing missing or ambiguous names", async () => {
  await client.execute("UPDATE user SET name = 'Alpha' WHERE id = 'outsider'");
  try {
    const result = teamData(
      await actions.resolveTeamUsersAction({
        teamId: "team",
        list: " alpha@example.com, BETA@example.com; missing\nguest\nALPHA\nalpha@example.com ",
      })
    );
    expect(result).toEqual([
      {
        identifier: "alpha@example.com",
        user: { id: "alpha", name: "alpha", alreadyMember: false },
        ambiguous: false,
      },
      {
        identifier: "BETA@example.com",
        user: { id: "beta", name: "beta", alreadyMember: true },
        ambiguous: false,
      },
      { identifier: "missing", user: null, ambiguous: false },
      { identifier: "guest", user: null, ambiguous: false },
      { identifier: "ALPHA", user: null, ambiguous: true },
    ]);
    expect(await getTeamRole("alpha", "team")).toBeNull();
  } finally {
    await client.execute(
      "UPDATE user SET name = 'outsider' WHERE id = 'outsider'"
    );
  }
});

it("adds a batch once and preserves existing owner and member roles on retry", async () => {
  const input = {
    teamId: "team",
    userIds: ["alpha", "outsider", "beta", "actor", "alpha"],
  };
  expect(teamData(await actions.addTeamMembersAction(input))).toEqual({
    added: 2,
    alreadyMembers: 2,
  });
  expect(teamData(await actions.addTeamMembersAction(input))).toEqual({
    added: 0,
    alreadyMembers: 4,
  });
  expect(await getTeamRole("alpha", "team")).toBe("member");
  expect(await getTeamRole("outsider", "team")).toBe("member");
  expect(await getTeamRole("actor", "team")).toBe("owner");
  expect(await getTeamRole("outsider", "other")).toBe("owner");
});

it("rejects invalid or oversized batches and searches before database access", async () => {
  const transaction = jest.spyOn(db, "transaction");
  for (const userIds of [
    [],
    [""],
    Array.from({ length: 51 }, (_, index) => `user-${index}`),
  ]) {
    expect(
      await actions.addTeamMembersAction({ teamId: "team", userIds })
    ).toEqual({ success: false, error: "invalid_input" });
  }
  expect(
    await actions.addTeamMembersAction({
      teamId: "team",
      userIds: ["alpha"],
      role: "owner",
    })
  ).toEqual({ success: false, error: "invalid_input" });
  for (const query of ["", "a", "x".repeat(255)]) {
    expect(
      await actions.searchTeamUsersAction({ teamId: "team", query })
    ).toEqual({ success: false, error: "invalid_input" });
  }
  for (const list of [
    " , ;\n",
    Array.from({ length: 51 }, (_, index) => `user-${index}`).join(","),
  ]) {
    expect(
      await actions.resolveTeamUsersAction({ teamId: "team", list })
    ).toEqual({ success: false, error: "invalid_input" });
  }
  expect(transaction).not.toHaveBeenCalled();
});

it.each(["guest", "missing"])(
  "rejects the whole batch when %s is a target",
  async (target) => {
    const before = await state();
    expect(
      await actions.addTeamMembersAction({
        teamId: "team",
        userIds: ["alpha", target],
      })
    ).toEqual({ success: false, error: "registered_required" });
    expect(await state()).toEqual(before);
  }
);

it("rechecks batch authority and rolls back all inserts after a database failure", async () => {
  beforeTeamTransaction(() =>
    client.execute(
      "UPDATE team_member SET role = 'member' WHERE id = 'actor-team'"
    )
  );
  expect(
    await actions.addTeamMembersAction({ teamId: "team", userIds: ["alpha"] })
  ).toEqual({ success: false, error: "owner_required" });
  await client.execute(
    "UPDATE team_member SET role = 'owner' WHERE id = 'actor-team'"
  );
  const before = await state();
  await client.execute(
    "CREATE TRIGGER reject_batch BEFORE INSERT ON team_member WHEN NEW.user_id = 'outsider' BEGIN SELECT RAISE(ABORT, 'private diagnostic'); END"
  );
  try {
    expect(
      await actions.addTeamMembersAction({
        teamId: "team",
        userIds: ["alpha", "outsider"],
      })
    ).toEqual({ success: false, error: "internal" });
    expect(await state()).toEqual(before);
  } finally {
    await client.execute("DROP TRIGGER reject_batch");
  }
});

it("matches exact accented user names without changing non-ASCII letters", async () => {
  await client.execute("UPDATE user SET name = 'Émilie' WHERE id = 'alpha'");
  try {
    expect(
      teamData(
        await actions.searchTeamUsersAction({ teamId: "team", query: "Émilie" })
      )
    ).toEqual([{ id: "alpha", name: "Émilie", alreadyMember: false }]);
    expect(
      teamData(
        await actions.resolveTeamUsersAction({ teamId: "team", list: "Émilie" })
      )
    ).toEqual([
      {
        identifier: "Émilie",
        user: { id: "alpha", name: "Émilie", alreadyMember: false },
        ambiguous: false,
      },
    ]);
  } finally {
    await client.execute("UPDATE user SET name = 'alpha' WHERE id = 'alpha'");
  }
});

it("blocks same-team members and rechecks target account state for batch additions", async () => {
  session("beta");
  for (const action of [
    () => actions.searchTeamUsersAction({ teamId: "team", query: "alpha" }),
    () => actions.resolveTeamUsersAction({ teamId: "team", list: "alpha" }),
    () => actions.addTeamMembersAction({ teamId: "team", userIds: ["alpha"] }),
  ])
    expect(await action()).toEqual({ success: false, error: "owner_required" });
  session();
  beforeTeamTransaction(() =>
    client.execute("UPDATE user SET is_guest = 1 WHERE id = 'alpha'")
  );
  const before = await state();
  expect(
    await actions.addTeamMembersAction({
      teamId: "team",
      userIds: ["alpha", "outsider"],
    })
  ).toEqual({ success: false, error: "registered_required" });
  expect(await state()).toEqual(before);
});
