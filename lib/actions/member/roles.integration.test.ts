import * as schema from "@/db/schema";
import { pushSQLiteSchema } from "drizzle-kit/api";
import type * as TestDatabase from "@/tests/helpers/database";
import { Role } from "@/lib/constants/role";
import { verifySession } from "@/lib/dal";
import { db } from "@/lib/db/client";
import { checkMemberRole } from "@/lib/db/member";
import {
  bulkImportMembersAction,
  updateMemberRoleAction,
  getBoardAccessAction,
} from "./action";

jest.mock("@/lib/db/client", () =>
  jest
    .requireActual<typeof TestDatabase>("@/tests/helpers/database")
    .createTestDatabase()
);
jest.mock("@/lib/dal", () => ({ verifySession: jest.fn() }));
jest.mock("@/lib/utils/logger", () => ({
  logger: { debug: jest.fn(), logAction: jest.fn() },
}));
jest.mock("@/lib/db/board", () => ({ fetchBoardsWhereUserIsAdmin: jest.fn() }));
jest.mock("@/lib/db/user", () => ({ findUserByEmail: jest.fn() }));
jest.mock("nanoid", () => ({ nanoid: () => crypto.randomUUID() }));

const client = db.$client;
const state = async () =>
  (await client.execute("SELECT * FROM member ORDER BY id")).rows;

beforeAll(async () => {
  const setup = await pushSQLiteSchema(schema, db);
  await setup.apply();
  await client.execute("PRAGMA foreign_keys = ON");
  for (const id of ["actor", "alpha", "beta", "gamma", "outsider"]) {
    await db
      .insert(schema.userTable)
      .values({ id, name: id, email: id + "@example.com", supabase_id: id });
  }
  await db.insert(schema.boardTable).values([
    { id: "source", title: "Source", state: 0 },
    { id: "target", title: "Target", state: 0 },
  ]);
});
beforeEach(async () => {
  jest.mocked(verifySession).mockResolvedValue({
    isAuth: true,
    userId: "actor",
    supabaseId: "actor",
    isGuest: false,
  });
  await client.executeMultiple(`
    DELETE FROM member; UPDATE board SET team_id = NULL, visibility = 'private'; DELETE FROM team_member; DELETE FROM team;
    INSERT INTO member(id,user_id,board_id,role) VALUES
      ('actor-source','actor','source',0), ('actor-target','actor','target',0),
      ('alpha-source','alpha','source',0), ('beta-source','beta','source',1),
      ('gamma-source','gamma','source',2), ('beta-target','beta','target',2);
  `);
});

it.each([Role.owner, Role.member, Role.guest])(
  "saves role %s only on the selected board",
  async (role) => {
    await expect(
      updateMemberRoleAction(" target ", " beta ", role)
    ).resolves.toEqual({
      ok: true,
      member: { id: "beta-target", userId: "beta", role },
    });
    expect(await checkMemberRole("beta", "target")).toBe(role);
    expect(await checkMemberRole("beta", "source")).toBe(Role.member);
  }
);

it("returns the last-owner rejection without changing stored rows", async () => {
  const before = await state();
  await expect(
    updateMemberRoleAction("target", "actor", Role.guest)
  ).resolves.toEqual({
    ok: false,
    error: "The board must have at least one owner.",
  });
  expect(await state()).toEqual(before);
});

it("allows an owner to step down after another owner is assigned", async () => {
  await updateMemberRoleAction("target", "beta", Role.owner);
  await updateMemberRoleAction("target", "actor", Role.member);
  expect(await checkMemberRole("actor", "target")).toBe(Role.member);
  expect(await checkMemberRole("beta", "target")).toBe(Role.owner);
});

it("keeps an owner when two owner demotions run at the same time", async () => {
  await updateMemberRoleAction("target", "beta", Role.owner);
  const results = await Promise.allSettled([
    updateMemberRoleAction("target", "actor", Role.member),
    updateMemberRoleAction("target", "beta", Role.member),
  ]);
  expect(
    results.filter((result) => result.status === "fulfilled" && result.value.ok)
  ).toHaveLength(1);
  const owners = (await state()).filter(
    (row) => row.board_id === "target" && row.role === Role.owner
  );
  expect(owners).toHaveLength(1);
});

it("does not restore ownership if the caller is demoted before the transaction", async () => {
  await updateMemberRoleAction("target", "beta", Role.owner);
  const transaction = db.transaction.bind(db);
  const pending = jest
    .spyOn(db, "transaction")
    .mockImplementationOnce(async (callback, config) => {
      jest.mocked(verifySession).mockResolvedValue({
        isAuth: true,
        userId: "beta",
        supabaseId: "beta",
        isGuest: false,
      });
      await updateMemberRoleAction("target", "actor", Role.guest);
      return transaction(callback, config);
    });
  try {
    await expect(
      updateMemberRoleAction("target", "actor", Role.owner)
    ).rejects.toThrow("Board owner access is required.");
    expect(await checkMemberRole("actor", "target")).toBe(Role.guest);
    expect(await checkMemberRole("beta", "target")).toBe(Role.owner);
  } finally {
    pending.mockRestore();
  }
});

it("rejects a member from another board without changing stored rows", async () => {
  const before = await state();
  await expect(
    updateMemberRoleAction("target", "alpha", Role.owner)
  ).rejects.toThrow("Member not found");
  expect(await state()).toEqual(before);
});

it.each([Role.member, Role.guest, null])(
  "denies role edits by caller role %s",
  async (role) => {
    if (role === null) {
      await client.execute("DELETE FROM member WHERE id = 'actor-target'");
    } else {
      await client.execute({
        sql: "UPDATE member SET role = ? WHERE id = 'actor-target'",
        args: [role],
      });
    }
    const before = await state();
    await expect(
      updateMemberRoleAction("target", "beta", Role.owner)
    ).rejects.toThrow();
    expect(await state()).toEqual(before);
  }
);

it.each([99, -1, "owner"])(
  "rejects invalid role %s without a write",
  async (role) => {
    const before = await state();
    await expect(
      updateMemberRoleAction("target", "beta", role as Role)
    ).rejects.toThrow();
    expect(await state()).toEqual(before);
  }
);

it("imports all source roles and keeps the role of an existing target member", async () => {
  await client.execute("DELETE FROM member WHERE id = 'beta-target'");
  const result = await bulkImportMembersAction("target", "source", [
    "alpha",
    "beta",
    "gamma",
    "alpha",
  ]);
  expect(result).toMatchObject({ imported: 3, skipped: 0 });
  expect(await checkMemberRole("alpha", "target")).toBe(Role.owner);
  expect(await checkMemberRole("beta", "target")).toBe(Role.member);
  expect(await checkMemberRole("gamma", "target")).toBe(Role.guest);
  await updateMemberRoleAction("target", "beta", Role.guest);
  await expect(
    bulkImportMembersAction("target", "source", ["beta"])
  ).resolves.toEqual({ imported: 0, skipped: 1, members: [] });
  expect(await checkMemberRole("beta", "target")).toBe(Role.guest);
});

it("reads the current source role when the import is saved", async () => {
  await client.execute("UPDATE member SET role = 2 WHERE id = 'alpha-source'");
  const result = await bulkImportMembersAction("target", "source", ["alpha"]);
  expect(result.members).toEqual([
    { id: expect.any(String), userId: "alpha", role: Role.guest },
  ]);
  expect(await checkMemberRole("alpha", "target")).toBe(Role.guest);
});

it.each(["source", "target"])(
  "requires owner access to %s at import time",
  async (boardId) => {
    await client.execute({
      sql: "UPDATE member SET role = 1 WHERE user_id = 'actor' AND board_id = ?",
      args: [boardId],
    });
    const before = await state();
    await expect(
      bulkImportMembersAction("target", "source", ["alpha"])
    ).rejects.toThrow();
    expect(await state()).toEqual(before);
  }
);

it.each(["source", "target"])(
  "denies an import if the caller loses %s ownership before the transaction",
  async (boardId) => {
    await updateMemberRoleAction("target", "beta", Role.owner);
    const transaction = db.transaction.bind(db);
    const pending = jest
      .spyOn(db, "transaction")
      .mockImplementationOnce(async (callback, config) => {
        const owner = boardId === "source" ? "alpha" : "beta";
        jest.mocked(verifySession).mockResolvedValue({
          isAuth: true,
          userId: owner,
          supabaseId: owner,
          isGuest: false,
        });
        await updateMemberRoleAction(boardId, "actor", Role.guest);
        return transaction(callback, config);
      });
    try {
      await expect(
        bulkImportMembersAction("target", "source", ["alpha"])
      ).rejects.toThrow("Board owner access is required.");
      expect(await checkMemberRole("actor", boardId)).toBe(Role.guest);
      expect(await checkMemberRole("alpha", "target")).toBeNull();
    } finally {
      pending.mockRestore();
    }
  }
);

it("rejects a selection that is absent from the source without a partial import", async () => {
  const before = await state();
  await expect(
    bulkImportMembersAction("target", "source", ["alpha", "outsider"])
  ).rejects.toThrow("no longer on the source board");
  expect(await state()).toEqual(before);
});

it("rejects client-supplied role grants in place of user IDs", async () => {
  const before = await state();
  await expect(
    bulkImportMembersAction("target", "source", [
      { userId: "gamma", role: Role.owner },
    ] as unknown as string[])
  ).rejects.toThrow();
  expect(await state()).toEqual(before);
});

async function inheritedOwner() {
  await client.executeMultiple(`
    INSERT INTO team (id, name) VALUES ('team', 'Product');
    INSERT INTO team_member (id, team_id, user_id, role) VALUES ('owner-team', 'team', 'actor', 'owner'), ('member-team', 'team', 'outsider', 'member');
    UPDATE board SET visibility = 'team', team_id = 'team';
    DELETE FROM member WHERE user_id = 'actor';
  `);
}

it("allows inherited owners to edit direct grants without converting inherited members", async () => {
  await inheritedOwner();
  expect(
    await updateMemberRoleAction("target", "beta", Role.member)
  ).toMatchObject({ ok: true });
  expect(
    await bulkImportMembersAction("target", "source", ["alpha"])
  ).toMatchObject({ imported: 1 });
  const before = await state();
  await expect(
    bulkImportMembersAction("target", "source", ["outsider"])
  ).rejects.toThrow("no longer on the source board");
  expect(await state()).toEqual(before);
});

it("rejects a direct role edit after inherited ownership is revoked before the transaction", async () => {
  await inheritedOwner();
  const transaction = db.transaction.bind(db);
  const pending = jest
    .spyOn(db, "transaction")
    .mockImplementationOnce(async (callback, config) => {
      await client.execute("DELETE FROM team_member WHERE user_id = 'actor'");
      return transaction(callback, config);
    });
  const before = await state();
  try {
    await expect(
      updateMemberRoleAction("target", "beta", Role.owner)
    ).rejects.toThrow("Board owner access is required.");
    expect(await state()).toEqual(before);
  } finally {
    pending.mockRestore();
  }
});

it("serializes the effective roster without email or fabricated direct IDs", async () => {
  await inheritedOwner();
  const access = await getBoardAccessAction("target");
  expect(access).toMatchObject({
    role: Role.owner,
    members: expect.arrayContaining([
      expect.objectContaining({
        id: null,
        userId: "actor",
        directRole: null,
        teamRole: "owner",
      }),
    ]),
  });
  expect(access?.members.every((member) => !("email" in member))).toBe(true);
});

it("skips a stale import selection with inherited target access without creating a direct grant", async () => {
  await inheritedOwner();
  await client.execute(
    "INSERT INTO member (id, user_id, board_id, role) VALUES ('outsider-source', 'outsider', 'source', 2)"
  );
  const before = await state();
  expect(
    await bulkImportMembersAction("target", "source", ["outsider"])
  ).toEqual({ imported: 0, skipped: 1, members: [] });
  expect(await state()).toEqual(before);
});

it("excludes people with inherited target access from direct import candidates", async () => {
  await inheritedOwner();
  await client.execute(
    "INSERT INTO member (id, user_id, board_id, role) VALUES ('outsider-source', 'outsider', 'source', 2)"
  );
  const { getMembersFromBoardWithExclusionAction } = await import("./action");
  expect(
    await getMembersFromBoardWithExclusionAction("source", "target")
  ).not.toEqual(
    expect.arrayContaining([expect.objectContaining({ userId: "outsider" })])
  );
});

it("does not project inherited write permissions for an anonymous session with a false local guest flag", async () => {
  await inheritedOwner();
  await client.execute(
    "INSERT INTO member (id, user_id, board_id, role) VALUES ('actor-target', 'actor', 'target', 0)"
  );
  jest.mocked(verifySession).mockResolvedValue({
    isAuth: true,
    userId: "actor",
    supabaseId: "actor",
    isGuest: true,
  });
  const access = await getBoardAccessAction("target");
  expect(access?.role).toBe(Role.guest);
  expect(
    access?.members.find(({ userId }) => userId === "actor")
  ).toMatchObject({
    role: Role.guest,
    teamRole: null,
    teamId: null,
    teamName: null,
  });
});
