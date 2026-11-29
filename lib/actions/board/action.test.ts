import * as schema from "@/db/schema";
import { pushSQLiteSchema } from "drizzle-kit/api";
const { boardTable, memberTable, userTable } = schema;
import { BoardState } from "@/lib/constants/board";
import { Role } from "@/lib/constants/role";
import { verifySession } from "@/lib/dal";
import { fetchBoards, fetchBoardsWhereUserIsAdmin } from "@/lib/db/board";
import { db } from "@/lib/db/client";
import type * as TestDatabase from "@/tests/helpers/database";
import { eq, inArray } from "drizzle-orm";
import {
  createBoardAction,
  deleteBoardAction,
  updateBoardAction,
} from "./action";

jest.mock("@/lib/db/client", () =>
  jest
    .requireActual<typeof TestDatabase>("@/tests/helpers/database")
    .createTestDatabase()
);
jest.mock("@/lib/dal", () => ({ verifySession: jest.fn() }));
jest.mock("@/lib/utils/logger", () => ({ logger: { debug: jest.fn() } }));
jest.mock("nanoid", () => ({ nanoid: () => crypto.randomUUID() }));

const boardId = "board-settings-test01";
const otherBoardId = "board-settings-test02";
const createdBoardId = "board-settings-test03";
const details = {
  title: "Updated board",
  description: "Sprint notes\nNext steps",
  visibility: "private" as const,
  teamId: null,
};
const state = () => db.select().from(boardTable).orderBy(boardTable.id);
const grants = async () =>
  (await db.$client.execute("SELECT * FROM member ORDER BY id")).rows;

beforeAll(async () => {
  const setup = await pushSQLiteSchema(schema, db);
  await setup.apply();
  await db.$client.execute("PRAGMA foreign_keys = ON");
  await db.insert(userTable).values({
    id: "owner",
    name: "Owner",
    email: "owner@example.invalid",
    supabase_id: "owner",
  });
  await db.insert(userTable).values({
    id: "other-owner",
    name: "Other owner",
    email: "other@example.invalid",
    supabase_id: "other-owner",
  });
  await db.insert(schema.teamTable).values([
    { id: "owned-team", name: "Owned" },
    { id: "other-team", name: "Other" },
  ]);
  await db.insert(schema.teamMemberTable).values([
    {
      id: "owned-team-owner",
      teamId: "owned-team",
      userId: "owner",
      role: "owner",
    },
    {
      id: "other-team-owner",
      teamId: "other-team",
      userId: "other-owner",
      role: "owner",
    },
  ]);
});

beforeEach(async () => {
  jest.mocked(verifySession).mockResolvedValue({
    isAuth: true,
    userId: "owner",
    supabaseId: "owner",
    isGuest: false,
  });
  await db.$client.execute("UPDATE user SET is_guest = 0 WHERE id = 'owner'");
  await db
    .delete(memberTable)
    .where(
      inArray(memberTable.boardId, [boardId, otherBoardId, createdBoardId])
    );
  await db
    .delete(boardTable)
    .where(inArray(boardTable.id, [boardId, otherBoardId, createdBoardId]));
  await createBoardAction(
    { id: boardId, title: "Original board", state: BoardState.active },
    []
  );
  await createBoardAction(
    { id: otherBoardId, title: "Other board", state: BoardState.active },
    []
  );
});

it("gives new boards empty descriptions and private visibility", async () => {
  expect(await fetchBoards("owner")).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        id: boardId,
        description: null,
        visibility: "private",
        teamId: null,
      }),
    ])
  );
});

it("creates a Team board through team ownership without a direct creator grant", async () => {
  const id = createdBoardId;
  await createBoardAction(
    {
      id,
      title: "Team board",
      state: BoardState.active,
      visibility: "team",
      teamId: "owned-team",
    },
    []
  );
  expect(
    (await fetchBoards("owner")).find((board) => board.id === id)
  ).toMatchObject({
    visibility: "team",
    teamId: "owned-team",
    creator: "owner",
  });
  expect(await fetchBoards("non-member")).toEqual([]);
  expect(
    await db.select().from(memberTable).where(eq(memberTable.boardId, id))
  ).toEqual([]);
});

it.each(["public", null])(
  "rejects invalid visibility on creation: %j",
  async (visibility) => {
    const before = await state();
    await expect(
      createBoardAction(
        {
          id: createdBoardId,
          title: "Invalid visibility",
          state: BoardState.active,
          visibility: visibility as unknown as "private",
        },
        []
      )
    ).rejects.toThrow();
    expect(await state()).toEqual(before);
  }
);

it("saves and reads all settings on only the selected board", async () => {
  const otherBefore = (await state()).find(
    (board) => board.id === otherBoardId
  );
  const saved = await updateBoardAction(boardId, details);
  expect(saved).toMatchObject({ id: boardId, ...details });
  for (const boards of [
    await fetchBoards("owner"),
    await fetchBoardsWhereUserIsAdmin("owner"),
  ]) {
    expect(boards.find((board) => board.id === boardId)).toMatchObject(details);
  }
  expect((await state()).find((board) => board.id === otherBoardId)).toEqual(
    otherBefore
  );
});

it("saves description-only and explicit access changes and clears descriptions", async () => {
  await updateBoardAction(boardId, {
    description: "Notes",
    visibility: "team",
    teamId: "owned-team",
  });
  expect(
    (await fetchBoards("owner")).find((board) => board.id === boardId)
  ).toMatchObject({ description: "Notes", visibility: "team" });
  await updateBoardAction(boardId, {
    visibility: "private",
    teamId: null,
  });
  expect(
    (await fetchBoards("owner")).find((board) => board.id === boardId)
  ).toMatchObject({
    title: "Original board",
    description: "Notes",
    visibility: "private",
  });
  await updateBoardAction(boardId, {
    description: "  ",
  });
  expect(
    (await fetchBoards("owner")).find((board) => board.id === boardId)
  ).toMatchObject({ description: null, visibility: "private" });
});

it("preserves an omitted or undefined description but clears an explicit null", async () => {
  await updateBoardAction(boardId, details);
  const saved = await updateBoardAction(boardId, {
    visibility: "team",
    teamId: "owned-team",
    description: undefined,
  });
  expect(saved).toMatchObject({
    title: details.title,
    description: details.description,
    visibility: "team",
  });
  expect(await updateBoardAction(boardId, { description: null })).toMatchObject(
    { title: details.title, description: null, visibility: "team" }
  );
});

it("accepts the description length limit and rejects larger writes", async () => {
  await updateBoardAction(boardId, {
    ...details,
    description: "x".repeat(2000),
  });
  const before = await state();
  await expect(
    updateBoardAction(boardId, { ...details, description: "x".repeat(2001) })
  ).rejects.toThrow();
  expect(await state()).toEqual(before);
});

it.each([Role.member, Role.guest, null])(
  "rejects changes from role %s without changing a board",
  async (role) => {
    if (role === null)
      await db.delete(memberTable).where(eq(memberTable.boardId, boardId));
    else
      await db
        .update(memberTable)
        .set({ role })
        .where(eq(memberTable.boardId, boardId));
    const before = await state();
    await expect(
      updateBoardAction(boardId, { visibility: "team" })
    ).rejects.toThrow();
    expect(await state()).toEqual(before);
  }
);

it("rejects an unauthenticated caller without changing a board", async () => {
  jest
    .mocked(verifySession)
    .mockRejectedValueOnce(new Error("Unauthenticated"));
  const before = await state();
  await expect(updateBoardAction(boardId, details)).rejects.toThrow(
    "Unauthenticated"
  );
  expect(await state()).toEqual(before);
});

it.each([
  {},
  { description: undefined },
  { state: BoardState.archived },
  { ...details, title: "   " },
  { ...details, title: "x".repeat(101) },
  { ...details, description: 42 },
  { ...details, visibility: "public" },
  { ...details, visibility: null },
])("rejects malformed settings without a partial write: %j", async (input) => {
  const before = await state();
  await expect(
    updateBoardAction(
      boardId,
      input as unknown as Parameters<typeof updateBoardAction>[1]
    )
  ).rejects.toThrow();
  expect(await state()).toEqual(before);
});

it("strips fields outside board settings", async () => {
  const input = {
    ...details,
    creator: "attacker",
    state: 99,
    id: otherBoardId,
  };
  await updateBoardAction(boardId, input);
  expect((await state()).find((board) => board.id === boardId)).toMatchObject({
    ...details,
    creator: "owner",
    state: BoardState.active,
  });
});

it.each(["update", "delete"])(
  "rejects %s when ownership is revoked before the write transaction",
  async (operation) => {
    const transaction = db.transaction.bind(db);
    const pending = jest
      .spyOn(db, "transaction")
      .mockImplementationOnce(async (callback, config) => {
        await db.$client.execute("DELETE FROM member WHERE user_id = 'owner'");
        return transaction(callback, config);
      });
    const before = await state();
    try {
      const { deleteBoardAction } = await import("./action");
      await expect(
        operation === "update"
          ? updateBoardAction(boardId, details)
          : deleteBoardAction(boardId)
      ).rejects.toThrow();
      expect(await state()).toEqual(before);
    } finally {
      pending.mockRestore();
    }
  }
);

it.each(["update", "delete"])(
  "rechecks inherited ownership before %s writes",
  async (operation) => {
    await db.$client
      .executeMultiple(`INSERT INTO team (id, name) VALUES ('write-team', 'Product');
    INSERT INTO team_member (id, team_id, user_id, role) VALUES ('write-owner', 'write-team', 'owner', 'owner');
    UPDATE board SET team_id = 'write-team', visibility = 'team' WHERE id = '${boardId}';
    DELETE FROM member WHERE board_id = '${boardId}';`);
    await expect(
      updateBoardAction(boardId, { description: "Inherited owner" })
    ).resolves.toMatchObject({ description: "Inherited owner" });
    const before = await state();
    const transaction = db.transaction.bind(db);
    const pending = jest
      .spyOn(db, "transaction")
      .mockImplementationOnce(async (callback, config) => {
        await db.$client.execute(
          "DELETE FROM team_member WHERE id = 'write-owner'"
        );
        return transaction(callback, config);
      });
    try {
      const { deleteBoardAction } = await import("./action");
      await expect(
        operation === "update"
          ? updateBoardAction(boardId, details)
          : deleteBoardAction(boardId)
      ).rejects.toThrow();
      expect(await state()).toEqual(before);
    } finally {
      pending.mockRestore();
      await db.$client.execute(
        "UPDATE board SET team_id = NULL, visibility = 'private' WHERE team_id = 'write-team'"
      );
      await db.$client.execute("DELETE FROM team WHERE id = 'write-team'");
    }
  }
);

it.each(["missing", "guest", "invalid"])(
  "grants the actor direct ownership on an explicit Private move with %s prior direct ownership",
  async (kind) => {
    await db.$client.executeMultiple(`
    INSERT INTO team (id, name) VALUES ('private-guard-team', 'Product');
    INSERT INTO team_member (id, team_id, user_id, role) VALUES ('private-guard-owner', 'private-guard-team', 'owner', 'owner');
  `);
    await db
      .update(boardTable)
      .set({ visibility: "team", teamId: "private-guard-team" })
      .where(eq(boardTable.id, boardId));
    await db.delete(memberTable).where(eq(memberTable.boardId, boardId));
    if (kind !== "missing") {
      const id = `direct-${kind}`;
      await db.insert(userTable).values({
        id,
        name: id,
        email: `${id}@example.invalid`,
        supabase_id: id,
        isGuest: kind === "guest",
      });
      await db.$client.execute({
        sql: "INSERT INTO member (id, user_id, board_id, role) VALUES (?, ?, ?, ?)",
        args: [id, id, boardId, kind === "guest" ? Role.owner : 99],
      });
    }
    try {
      await expect(
        updateBoardAction(boardId, {
          description: "Inherited owner can still edit",
        })
      ).resolves.toMatchObject({ visibility: "team" });
      const teams = (
        await db.$client.execute("SELECT * FROM team_member ORDER BY id")
      ).rows;
      await expect(
        updateBoardAction(boardId, { visibility: "private", teamId: null })
      ).resolves.toMatchObject({
        visibility: "private",
        teamId: null,
        creator: "owner",
      });
      expect(
        (
          await db.$client.execute({
            sql: "SELECT user_id, role FROM member WHERE board_id = ? AND user_id = 'owner'",
            args: [boardId],
          })
        ).rows
      ).toEqual([{ user_id: "owner", role: Role.owner }]);
      expect(
        (await db.$client.execute("SELECT * FROM team_member ORDER BY id")).rows
      ).toEqual(teams);
    } finally {
      await db
        .update(boardTable)
        .set({ teamId: null, visibility: "private" })
        .where(eq(boardTable.id, boardId));
      await db.$client.execute(
        "DELETE FROM team WHERE id = 'private-guard-team'"
      );
    }
  }
);

it.each([
  { visibility: "team" as const },
  { visibility: "private" as const, teamId: "owned-team" },
  { visibility: "team" as const, teamId: "other-team" },
])("rejects an invalid or unowned creation destination: %j", async (access) => {
  const before = await state();
  const beforeGrants = await grants();
  await expect(
    createBoardAction(
      {
        id: createdBoardId,
        title: "Rejected board",
        state: BoardState.active,
        ...access,
      },
      []
    )
  ).rejects.toThrow();
  expect(await state()).toEqual(before);
  expect(await grants()).toEqual(beforeGrants);
});

it.each([
  { visibility: "team" as const },
  { teamId: "owned-team" },
  { visibility: "private" as const, teamId: "owned-team" },
  { visibility: "team" as const, teamId: null },
  { visibility: "team" as const, teamId: "other-team" },
])(
  "rejects incomplete, inconsistent or unowned move settings: %j",
  async (access) => {
    const before = await state();
    const beforeGrants = await grants();
    await expect(
      updateBoardAction(boardId, { title: "Must not save", ...access })
    ).rejects.toThrow();
    expect(await state()).toEqual(before);
    expect(await grants()).toEqual(beforeGrants);
  }
);

it.each(["session", "local", "legacy-session"])(
  "denies Private and Team creation for a %s guest",
  async (kind) => {
    jest.mocked(verifySession).mockResolvedValue({
      isAuth: true,
      userId: "owner",
      supabaseId: "owner",
      isGuest: kind !== "local",
    });
    await db.$client.execute(
      `UPDATE user SET is_guest = ${kind === "local" ? "1" : kind === "legacy-session" ? "NULL" : "0"} WHERE id = 'owner'`
    );
    const before = await state();
    const beforeGrants = await grants();
    for (const access of [
      { visibility: "private" as const, teamId: null },
      { visibility: "team" as const, teamId: "owned-team" },
    ]) {
      await expect(
        createBoardAction(
          {
            id: createdBoardId,
            title: "Denied board",
            state: BoardState.active,
            ...access,
          },
          []
        )
      ).rejects.toThrow("registered account");
    }
    expect(await state()).toEqual(before);
    expect(await grants()).toEqual(beforeGrants);
  }
);

it("moves through team access and Private access without changing board identity, contents, links or archive state", async () => {
  await db.$client.executeMultiple(`
    UPDATE member SET updated_at = 946684800 WHERE board_id = '${boardId}' AND user_id = 'owner';
    UPDATE board SET state = 1, description = 'Keep notes' WHERE id = '${boardId}';
    INSERT INTO member(id, board_id, user_id, role) VALUES ('retained-direct', '${boardId}', 'other-owner', 1);
    INSERT INTO post(id,content,board_id,user_id,post_type) VALUES ('retained-post','Keep content','${boardId}','owner',0);
    INSERT INTO vote(id,user_id,board_id,post_id) VALUES ('retained-vote','owner','${boardId}','retained-post');
    INSERT INTO action(id,user_id,board_id,post_id) VALUES ('retained-task','owner','${boardId}','retained-post');
    INSERT INTO links(board_id,token,role,creator) VALUES ('${boardId}','retained-link',1,'owner');
  `);
  const [before] = await db
    .select()
    .from(boardTable)
    .where(eq(boardTable.id, boardId));
  const beforeGrants = await grants();
  const childState = async () =>
    Promise.all(
      ["post", "vote", "action", "links"].map(
        async (table) =>
          (await db.$client.execute(`SELECT * FROM ${table}`)).rows
      )
    );
  const children = await childState();
  await updateBoardAction(boardId, {
    visibility: "team",
    teamId: "owned-team",
  });
  await updateBoardAction(boardId, { title: "Ordinary edit" });
  expect(await grants()).toEqual(beforeGrants);
  expect((await state()).find(({ id }) => id === boardId)).toMatchObject({
    teamId: "owned-team",
    visibility: "team",
  });
  await updateBoardAction(boardId, { visibility: "private", teamId: null });
  expect((await state()).find(({ id }) => id === boardId)).toMatchObject({
    ...before,
    title: "Ordinary edit",
    updatedAt: expect.any(Date),
  });
  expect(await grants()).toEqual(beforeGrants);
  expect(await childState()).toEqual(children);
});

it("rechecks destination ownership inside a move transaction", async () => {
  const before = await state();
  const transaction = db.transaction.bind(db);
  const pending = jest
    .spyOn(db, "transaction")
    .mockImplementationOnce(async (callback, config) => {
      await db.$client.execute(
        "UPDATE team_member SET role = 'member' WHERE id = 'owned-team-owner'"
      );
      return transaction(callback, config);
    });
  try {
    await expect(
      updateBoardAction(boardId, { visibility: "team", teamId: "owned-team" })
    ).rejects.toThrow("Team owner access is required");
    expect(await state()).toEqual(before);
  } finally {
    pending.mockRestore();
    await db.$client.execute(
      "UPDATE team_member SET role = 'owner' WHERE id = 'owned-team-owner'"
    );
  }
});

it("lets a direct Owner edit ordinary details without ownership of the current team", async () => {
  await db
    .update(boardTable)
    .set({ visibility: "team", teamId: "other-team" })
    .where(eq(boardTable.id, boardId));
  const beforeGrants = await grants();
  await expect(
    updateBoardAction(boardId, { title: "Direct owner edit" })
  ).resolves.toMatchObject({
    title: "Direct owner edit",
    visibility: "team",
    teamId: "other-team",
  });
  expect(await grants()).toEqual(beforeGrants);
});

it("rejects malformed deletion IDs before authorization and uses the parsed ID", async () => {
  const before = await state();
  await expect(deleteBoardAction("bad")).rejects.toThrow();
  expect(await state()).toEqual(before);
});

it.each(["removed", "demoted"])(
  "rejects creation when team ownership is %s before the transaction",
  async (change) => {
    await db.insert(schema.teamMemberTable).values({
      id: "grant-test-owner",
      teamId: "owned-team",
      userId: "other-owner",
      role: "owner",
    });
    const transaction = db.transaction.bind(db);
    const pending = jest
      .spyOn(db, "transaction")
      .mockImplementationOnce(async (callback, config) => {
        await db.$client.execute(
          change === "removed"
            ? "DELETE FROM team_member WHERE id = 'owned-team-owner'"
            : "UPDATE team_member SET role = 'member' WHERE id = 'owned-team-owner'"
        );
        return transaction(callback, config);
      });
    const before = await state();
    const beforeGrants = await grants();
    try {
      await expect(
        createBoardAction(
          {
            id: createdBoardId,
            title: "Optional recipients",
            state: BoardState.active,
            visibility: "team",
            teamId: "owned-team",
          },
          ["owner@example.invalid"]
        )
      ).rejects.toThrow();
      expect(await state()).toEqual(before);
      expect(await grants()).toEqual(beforeGrants);
      expect(
        (
          await db.$client.execute(
            "SELECT role FROM team_member WHERE id = 'grant-test-owner'"
          )
        ).rows
      ).toEqual([{ role: "owner" }]);
      expect(
        (
          await db.$client.execute(
            "SELECT role FROM team_member WHERE id = 'owned-team-owner'"
          )
        ).rows
      ).toEqual(change === "removed" ? [] : [{ role: "member" }]);
    } finally {
      pending.mockRestore();
      await db.$client.executeMultiple(`
        INSERT INTO team_member (id,team_id,user_id,role) VALUES ('owned-team-owner','owned-team','owner','owner')
          ON CONFLICT(team_id,user_id) DO UPDATE SET role = 'owner';
        DELETE FROM team_member WHERE id = 'grant-test-owner';
      `);
    }
  }
);

it.each(["private", "team"] as const)(
  "rolls back %s creation when a later recipient insert fails",
  async (visibility) => {
    const before = await state();
    const beforeGrants = await grants();
    await db.$client.execute(
      `CREATE TRIGGER fail_second_recipient BEFORE INSERT ON member WHEN NEW.board_id = '${createdBoardId}' AND NEW.user_id = 'owner' AND EXISTS (SELECT 1 FROM member WHERE board_id = NEW.board_id AND user_id = 'other-owner') BEGIN SELECT RAISE(ABORT, 'recipient failure'); END`
    );
    try {
      await expect(
        createBoardAction(
          {
            id: createdBoardId,
            title: "Rollback",
            state: BoardState.active,
            visibility,
            teamId: visibility === "team" ? "owned-team" : null,
          },
          ["other@example.invalid", "owner@example.invalid"]
        )
      ).rejects.toMatchObject({
        cause: expect.objectContaining({
          message: expect.stringContaining("recipient failure"),
        }),
      });
      expect(await state()).toEqual(before);
      expect(await grants()).toEqual(beforeGrants);
    } finally {
      await db.$client.execute("DROP TRIGGER fail_second_recipient");
    }
  }
);

it("rejects malformed creation state without writing", async () => {
  const before = await state();
  const beforeGrants = await grants();
  await expect(
    createBoardAction(
      { id: createdBoardId, title: "Invalid state", state: 99 as BoardState },
      []
    )
  ).rejects.toThrow();
  expect(await state()).toEqual(before);
  expect(await grants()).toEqual(beforeGrants);
});

it("accepts archived state on creation", async () => {
  await createBoardAction(
    { id: createdBoardId, title: "Archived", state: BoardState.archived },
    []
  );
  expect((await state()).find(({ id }) => id === createdBoardId)?.state).toBe(
    BoardState.archived
  );
});

it("promotes a weaker direct grant on a Private move", async () => {
  await db
    .update(boardTable)
    .set({ visibility: "team", teamId: "owned-team" })
    .where(eq(boardTable.id, boardId));
  await db.$client.execute(
    `UPDATE member SET role = ${Role.member}, updated_at = 946684800 WHERE board_id = '${boardId}' AND user_id = 'owner'`
  );
  await updateBoardAction(boardId, { visibility: "private", teamId: null });
  const [grant] = await db
    .select()
    .from(memberTable)
    .where(eq(memberTable.boardId, boardId));
  expect(grant.role).toBe(Role.owner);
  expect(grant.updatedAt.getTime()).toBeGreaterThan(946684800000);
});

it.each(["private", "team"] as const)(
  "preserves optional registered recipients for a current %s board Owner",
  async (visibility) => {
    await expect(
      createBoardAction(
        {
          id: createdBoardId,
          title: "Optional recipients",
          state: BoardState.active,
          visibility,
          teamId: visibility === "team" ? "owned-team" : null,
        },
        ["other@example.invalid"]
      )
    ).resolves.toBe(createdBoardId);
    const members = await db
      .select()
      .from(memberTable)
      .where(eq(memberTable.boardId, createdBoardId));
    expect(members).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ userId: "other-owner", role: Role.member }),
      ])
    );
    expect(members).toHaveLength(visibility === "private" ? 2 : 1);
  }
);
