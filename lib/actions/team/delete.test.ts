import * as schema from "@/db/schema";
import type * as TestDatabase from "@/tests/helpers/database";
import {
  beforeTeamTransaction,
  guestSessions,
  initializeTeamDatabase,
  session,
} from "@/tests/helpers/team-fixtures";
import { createHash, randomUUID } from "node:crypto";
import { verifySession } from "@/lib/dal";
import { db } from "@/lib/db/client";
import * as deletionDatabase from "@/lib/db/teamDeletion";
import { leaveTeam } from "@/lib/db/team";
import { Role } from "@/lib/constants/role";
import { BoardState } from "@/lib/constants/board";
import type { TeamDeletionInput } from "@/lib/types/team";
import type { Row } from "@libsql/client";
import { previewTeamDeletionAction, deleteTeamAction } from "./delete";

jest.mock("server-only", () => ({}), { virtual: true });
jest.mock("@/lib/db/client", () =>
  jest
    .requireActual<typeof TestDatabase>("@/tests/helpers/database")
    .createTestDatabase()
);
jest.mock("@/lib/dal", () => ({ verifySession: jest.fn() }));
jest.mock("@/lib/utils/logger", () => ({ logger: { debug: jest.fn() } }));
jest.mock("nanoid", () => ({ nanoid: () => crypto.randomUUID() }));
const client = db.$client;
const tables = [
  "user",
  "team",
  "team_member",
  "team_invitation",
  "board",
  "post",
  "member",
  "vote",
  "action",
  "links",
] as const;
const digest = (value: unknown) =>
  createHash("sha256").update(String(value)).digest("hex");
async function snapshot(): Promise<Record<(typeof tables)[number], Row[]>> {
  const result = await Promise.all(
    tables.map(async (table) => {
      const rows = (await client.execute(`SELECT * FROM ${table} ORDER BY id`))
        .rows;
      return [
        table,
        table === "links"
          ? rows.map(({ token, ...row }) => ({
              ...row,
              tokenDigest: digest(token),
            }))
          : rows,
      ] as const;
    })
  );
  return Object.fromEntries(result) as Record<(typeof tables)[number], Row[]>;
}
const input = (
  mode: TeamDeletionInput["mode"] = "personal"
): TeamDeletionInput => ({
  teamId: "team",
  mode,
  expectedBoardIds: ["active", "archived"],
  ...(mode === "delete" ? { confirmationName: "Product" } : {}),
});
beforeAll(async () => {
  await initializeTeamDatabase();
});
beforeEach(async () => {
  session();
  await client.executeMultiple(
    "DROP TRIGGER IF EXISTS reject_team_delete; DELETE FROM board; DELETE FROM team; DELETE FROM user;"
  );
  for (const id of ["actor", "direct", "inherited", "outsider"])
    await db.insert(schema.userTable).values({
      id,
      name: id,
      email: `${id}@example.invalid`,
      supabase_id: id,
      isGuest: false,
    });
  await db.insert(schema.teamTable).values([
    { id: "team", name: "Product" },
    { id: "other", name: "Other" },
  ]);
  await db.insert(schema.teamMemberTable).values([
    { id: "actor-team", teamId: "team", userId: "actor", role: "owner" },
    {
      id: "inherited-team",
      teamId: "team",
      userId: "inherited",
      role: "member",
    },
    {
      id: "outsider-other",
      teamId: "other",
      userId: "outsider",
      role: "owner",
    },
  ]);
  for (const [id, teamId, state] of [
    ["active", "team", BoardState.active],
    ["archived", "team", BoardState.archived],
    ["other-board", "other", BoardState.active],
    ["private", null, BoardState.archived],
  ] as const) {
    await db.insert(schema.boardTable).values({
      id,
      title: id,
      teamId,
      visibility: teamId ? "team" : "private",
      state,
      description: `Notes for ${id}`,
      creator: "direct",
      createdAt: new Date("2020-01-01"),
      updatedAt: new Date("2020-02-01"),
    });
    await db.insert(schema.postTable).values({
      id: `post-${id}`,
      boardId: id,
      author: "direct",
      content: `Post for ${id}`,
      type: 0,
      voteCount: 1,
    });
    await db.insert(schema.voteTable).values({
      id: `vote-${id}`,
      boardId: id,
      postId: `post-${id}`,
      userId: "direct",
    });
    await db.insert(schema.taskTable).values({
      id: `task-${id}`,
      boardId: id,
      postId: `post-${id}`,
      userId: "direct",
    });
    await db.insert(schema.memberTable).values({
      id: `owner-${id}`,
      boardId: id,
      userId: "direct",
      role: Role.owner,
    });
    await db.insert(schema.linksTable).values({
      boardId: id,
      token: randomUUID(),
      role: Role.member,
      creator: "direct",
    });
  }
  await db.insert(schema.memberTable).values([
    {
      id: "actor-direct",
      boardId: "active",
      userId: "actor",
      role: Role.guest,
      createdAt: new Date("2020-03-01"),
      updatedAt: new Date("2020-04-01"),
    },
    {
      id: "member-active",
      boardId: "active",
      userId: "outsider",
      role: Role.member,
    },
  ]);
  await db.insert(schema.teamInvitationTable).values([
    {
      id: "team-link",
      teamId: "team",
      tokenHash: digest(randomUUID()),
      invitedBy: "actor",
    },
    {
      id: "other-link",
      teamId: "other",
      tokenHash: digest(randomUUID()),
      invitedBy: "outsider",
    },
  ]);
});
afterEach(async () => {
  jest.restoreAllMocks();
  await client.execute("DROP TRIGGER IF EXISTS reject_team_delete");
});
it("previews active and archived IDs only for a registered Owner, without writes", async () => {
  const before = await snapshot();
  expect(await previewTeamDeletionAction({ teamId: "team" })).toEqual({
    success: true,
    data: {
      teamId: "team",
      teamName: "Product",
      boards: [
        { id: "active", title: "active", state: BoardState.active },
        { id: "archived", title: "archived", state: BoardState.archived },
      ],
    },
  });
  expect(await snapshot()).toEqual(before);
});
it.each([Role.guest, Role.owner])(
  "preserves all board content, metadata and direct sharing, and retains the acting Owner's grant identity and timestamps from role %s",
  async (role) => {
    await client.execute({
      sql: "UPDATE member SET role = ? WHERE id = 'actor-direct'",
      args: [role],
    });
    const before = await snapshot();
    expect(await deleteTeamAction(input())).toEqual({
      success: true,
      data: { mode: "personal", boardCount: 2 },
    });
    const after = await snapshot();
    expect(after.board).toEqual(
      before.board.map((row) =>
        row.team_id === "team"
          ? { ...row, team_id: null, visibility: "private" }
          : row
      )
    );
    for (const table of ["user", "post", "vote", "action", "links"] as const)
      expect(after[table]).toEqual(before[table]);
    for (const grant of before.member)
      expect(after.member).toContainEqual(
        grant.id === "actor-direct" ? { ...grant, role: Role.owner } : grant
      );
    expect(after.member).toHaveLength(before.member.length + 1);
    expect(after.member).toContainEqual(
      expect.objectContaining({
        board_id: "archived",
        user_id: "actor",
        role: Role.owner,
      })
    );
    for (const table of ["team", "team_member", "team_invitation"] as const)
      expect(after[table]).toEqual(
        before[table].filter((row) =>
          table === "team" ? row.id !== "team" : row.team_id !== "team"
        )
      );
  }
);
it("converts a board set larger than a bulk insert parameter limit", async () => {
  await client.execute(`
    WITH RECURSIVE sequence(value) AS (
      SELECT 1 UNION ALL SELECT value + 1 FROM sequence WHERE value < 9000
    )
    INSERT INTO board (id, title, team_id, visibility, state)
    SELECT 'scale-' || value, 'Scale board ' || value, 'team', 'team', 0 FROM sequence
  `);
  const previewResult = await previewTeamDeletionAction({ teamId: "team" });
  if (!previewResult.success) throw new Error("Expected a successful preview");
  const expectedBoardIds = previewResult.data.boards.map(({ id }) => id);
  expect(expectedBoardIds).toHaveLength(9002);
  await expect(
    deleteTeamAction({ ...input(), expectedBoardIds })
  ).resolves.toEqual({
    success: true,
    data: { mode: "personal", boardCount: 9002 },
  });
  const converted = await client.execute(`
    SELECT COUNT(*) AS count FROM board
    JOIN member ON member.board_id = board.id
    WHERE (board.id IN ('active', 'archived') OR board.id GLOB 'scale-*')
      AND board.team_id IS NULL AND board.visibility = 'private'
      AND member.user_id = 'actor' AND member.role = ${Role.owner}
  `);
  expect(converted.rows[0].count).toBe(9002);
});
it("permanently deletes both board states and dependent rows but leaves unrelated data unchanged", async () => {
  const before = await snapshot();
  expect(
    await deleteTeamAction({
      ...input("delete"),
      confirmationName: "  Product  ",
    })
  ).toEqual({ success: true, data: { mode: "delete", boardCount: 2 } });
  const after = await snapshot();
  expect(after.user).toEqual(before.user);
  expect(after.board).toEqual(
    before.board.filter((row) => row.team_id !== "team")
  );
  for (const table of ["member", "post", "vote", "action", "links"] as const)
    expect(after[table]).toEqual(
      before[table].filter(
        (row) => !["active", "archived"].includes(String(row.board_id))
      )
    );
  for (const table of ["team", "team_member", "team_invitation"] as const)
    expect(after[table]).toEqual(
      before[table].filter((row) =>
        table === "team" ? row.id !== "team" : row.team_id !== "team"
      )
    );
});
it.each([
  { confirmationName: "Wrong", error: "stale_name" },
  { confirmationName: "product", error: "stale_name" },
  { confirmationName: undefined, error: "invalid_input" },
])(
  "rejects mismatched confirmation $confirmationName without any change",
  async ({ confirmationName, error }) => {
    const before = await snapshot();
    await expect(
      deleteTeamAction({ ...input("delete"), confirmationName })
    ).resolves.toEqual({
      success: false,
      error,
    });
    expect(await snapshot()).toEqual(before);
  }
);
it.each([
  { mode: "unsupported", code: "invalid_input" },
  { expectedBoardIds: ["active", "active"], code: "invalid_input" },
  { expectedBoardIds: ["active", "other-board"], code: "stale_boards" },
  { expectedBoardIds: ["active"], code: "stale_boards" },
  { extra: true, code: "invalid_input" },
])("rejects invalid or unconfirmed input %j", async ({ code, ...change }) => {
  const before = await snapshot();
  await expect(deleteTeamAction({ ...input(), ...change })).resolves.toEqual({
    success: false,
    error: code,
  });
  expect(await snapshot()).toEqual(before);
});
it.each([
  {
    kind: "member",
    userId: "inherited",
    isGuest: false,
    storedGuest: 0,
    error: "owner_required",
  },
  {
    kind: "outsider",
    userId: "outsider",
    isGuest: false,
    storedGuest: 0,
    error: "owner_required",
  },
  ...guestSessions.map(({ kind, ...guest }) => ({
    ...guest,
    kind: `${kind}-guest`,
    userId: "actor",
    error: "registered_required",
  })),
])(
  "denies preview and deletion for $kind",
  async ({ userId, isGuest, storedGuest, error }) => {
    session(userId, isGuest);
    await client.execute({
      sql: "UPDATE user SET is_guest = ? WHERE id = ?",
      args: [storedGuest, userId],
    });
    const before = await snapshot();
    await expect(
      previewTeamDeletionAction({ teamId: "team" })
    ).resolves.toEqual({
      success: false,
      error,
    });
    for (const mode of ["personal", "delete"] as const)
      await expect(deleteTeamAction(input(mode))).resolves.toEqual({
        success: false,
        error,
      });
    expect(await snapshot()).toEqual(before);
  }
);
const boardSetChanges = [
  {
    kind: "added",
    change: async () =>
      db.insert(schema.boardTable).values({
        id: "new",
        title: "New",
        teamId: "team",
        visibility: "team",
        state: BoardState.active,
      }),
  },
  {
    kind: "same-count",
    change: () =>
      client.executeMultiple(
        "UPDATE board SET team_id=NULL,visibility='private' WHERE id='archived'; UPDATE board SET team_id='team',visibility='team' WHERE id='private';"
      ),
  },
];
it.each([
  {
    kind: "owner",
    change: () =>
      client.execute(
        "UPDATE team_member SET role='member' WHERE id='actor-team'"
      ),
    mode: "personal" as const,
    error: "owner_required",
  },
  {
    kind: "account",
    change: () => client.execute("UPDATE user SET is_guest=1 WHERE id='actor'"),
    mode: "personal" as const,
    error: "registered_required",
  },
  ...boardSetChanges.map((testCase) => ({
    ...testCase,
    mode: "personal" as const,
    error: "stale_boards",
  })),
  {
    kind: "name",
    change: () =>
      client.execute("UPDATE team SET name='Renamed' WHERE id='team'"),
    mode: "delete" as const,
    error: "stale_name",
  },
])(
  "rechecks mutable $kind state after auth and inside the transaction",
  async ({ change, mode, error }) => {
    beforeTeamTransaction(change);
    await expect(deleteTeamAction(input(mode))).resolves.toEqual({
      success: false,
      error,
    });
    expect(
      (await client.execute("SELECT * FROM team WHERE id='team'")).rows
    ).toHaveLength(1);
  }
);
it.each(boardSetChanges)(
  "rejects a $kind board set after preview and supports an explicit fresh preview",
  async ({ change }) => {
    const previewResult = await previewTeamDeletionAction({ teamId: "team" });
    if (!previewResult.success)
      throw new Error("Expected a successful preview");
    const preview = previewResult.data;
    await change();
    const before = await snapshot();
    await expect(
      deleteTeamAction({
        ...input(),
        expectedBoardIds: preview.boards.map((board) => board.id),
      })
    ).resolves.toEqual({ success: false, error: "stale_boards" });
    expect(await snapshot()).toEqual(before);
    const freshResult = await previewTeamDeletionAction({ teamId: "team" });
    if (!freshResult.success) throw new Error("Expected a successful preview");
    const fresh = freshResult.data;
    await expect(
      deleteTeamAction({
        ...input(),
        expectedBoardIds: fresh.boards.map((board) => board.id),
      })
    ).resolves.toEqual({
      success: true,
      data: { mode: "personal", boardCount: fresh.boards.length },
    });
  }
);
it.each(["personal", "delete"] as const)(
  "rolls back all %s writes after affected boards have been changed",
  async (mode) => {
    const before = await snapshot();
    await client.execute(
      `CREATE TRIGGER reject_team_delete BEFORE DELETE ON team WHEN OLD.id='team' BEGIN SELECT RAISE(ABORT,'Injected after board writes') WHERE NOT EXISTS(SELECT 1 FROM board WHERE team_id='team'); SELECT RAISE(ABORT,'Boards still attached'); END`
    );
    await expect(
      deletionDatabase.deleteTeam(input(mode), "actor", false)
    ).rejects.toMatchObject({
      cause: expect.objectContaining({
        message: expect.stringContaining("Injected after board writes"),
      }),
    });
    expect(await snapshot()).toEqual(before);
    await expect(deleteTeamAction(input(mode))).resolves.toEqual({
      success: false,
      error: "internal",
    });
    expect(await snapshot()).toEqual(before);
  }
);
it("allows the sole registered Owner to delete an empty team, without changing the normal last-owner rule", async () => {
  await expect(leaveTeam("team", "actor", false)).rejects.toThrow(
    "at least one owner"
  );
  await client.execute("DELETE FROM board WHERE team_id='team'");
  const before = await snapshot();
  expect(
    await deleteTeamAction({
      teamId: "team",
      mode: "delete",
      expectedBoardIds: [],
    })
  ).toEqual({ success: true, data: { mode: "delete", boardCount: 0 } });
  const after = await snapshot();
  for (const table of [
    "board",
    "post",
    "vote",
    "action",
    "links",
    "member",
    "user",
  ] as const)
    expect(after[table]).toEqual(before[table]);
});
it("rejects signed-out calls before any transaction and validates the preview boundary strictly", async () => {
  const before = await snapshot();
  await expect(
    previewTeamDeletionAction({ teamId: "team", actorId: "outsider" })
  ).resolves.toEqual({ success: false, error: "invalid_input" });
  jest.mocked(verifySession).mockRejectedValue(new Error("Signed out"));
  const transaction = jest.spyOn(db, "transaction");
  await expect(previewTeamDeletionAction({ teamId: "team" })).rejects.toThrow(
    "Signed out"
  );
  await expect(deleteTeamAction(input())).rejects.toThrow("Signed out");
  expect(transaction).not.toHaveBeenCalled();
  expect(await snapshot()).toEqual(before);
});

it("does not delete a board added after an empty-team preview", async () => {
  await client.execute("DELETE FROM board WHERE team_id='team'");
  expect(await previewTeamDeletionAction({ teamId: "team" })).toMatchObject({
    success: true,
    data: { boards: [] },
  });
  await db.insert(schema.boardTable).values({
    id: "new-after-empty",
    title: "New board",
    teamId: "team",
    visibility: "team",
    state: BoardState.active,
  });
  const before = await snapshot();
  await expect(
    deleteTeamAction({ teamId: "team", mode: "delete", expectedBoardIds: [] })
  ).resolves.toEqual({ success: false, error: "stale_boards" });
  expect(await snapshot()).toEqual(before);
});

it("returns safe expected failures without losing transaction rejection", async () => {
  const before = await snapshot();
  await expect(
    deleteTeamAction({ ...input(), expectedBoardIds: [] })
  ).resolves.toEqual({ success: false, error: "stale_boards" });
  await expect(
    deleteTeamAction({ ...input("delete"), confirmationName: "product" })
  ).resolves.toEqual({ success: false, error: "stale_name" });
  session("inherited");
  await expect(previewTeamDeletionAction({ teamId: "team" })).resolves.toEqual({
    success: false,
    error: "owner_required",
  });
  expect(await snapshot()).toEqual(before);
});

it("keeps unknown database errors private in both action results", async () => {
  const diagnostic = new Error("Unpublished database diagnostic details");
  jest
    .spyOn(deletionDatabase, "previewTeamDeletion")
    .mockRejectedValueOnce(diagnostic);
  jest.spyOn(deletionDatabase, "deleteTeam").mockRejectedValueOnce(diagnostic);
  await expect(previewTeamDeletionAction({ teamId: "team" })).resolves.toEqual({
    success: false,
    error: "internal",
  });
  await expect(deleteTeamAction(input())).resolves.toEqual({
    success: false,
    error: "internal",
  });
});
