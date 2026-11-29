import * as schema from "@/db/schema";
import { pushSQLiteSchema } from "drizzle-kit/api";
/// <reference types="jest" />
import type * as TestDatabase from "@/tests/helpers/database";
import { Role } from "@/lib/constants/role";
import { db } from "./client";
import { bulkAddMembers, checkMemberRole } from "./member";
import { explainQuery } from "@/tests/helpers/query-plan";

jest.mock("./client", () =>
  jest
    .requireActual<typeof TestDatabase>("@/tests/helpers/database")
    .createTestDatabase()
);

const client = db.$client;
/** Reads stored rows in a stable order for before-and-after comparisons. */
const state = async () =>
  (await client.execute("SELECT * FROM member ORDER BY id")).rows;
beforeAll(async () => {
  const setup = await pushSQLiteSchema(schema, db);
  await setup.apply();
  await client.execute("PRAGMA foreign_keys = ON");
  for (const id of ["user-one", "user-two", "user-new"]) {
    await db.insert(schema.userTable).values({
      id,
      name: id,
      email: id + "@example.invalid",
      supabase_id: id,
    });
  }
  await db.insert(schema.boardTable).values([
    { id: "board-a", title: "Board A", state: 0 },
    { id: "board-b", title: "Board B", state: 0 },
  ]);
});
beforeEach(async () => {
  await client.executeMultiple(`
    DELETE FROM member;
    INSERT INTO member(id,user_id,board_id,role) VALUES
      ('one-a','user-one','board-a',0),
      ('two-a','user-two','board-a',1),
      ('one-b','user-one','board-b',2);
  `);
});

it.each([
  { user: "user-one", board: "board-a", role: Role.owner },
  { user: "user-two", board: "board-a", role: Role.member },
  { user: "user-one", board: "board-b", role: Role.guest },
  { user: "user-two", board: "board-b", role: null },
  { user: "user-new", board: "board-a", role: null },
  { user: "user-one", board: "missing-board", role: null },
])(
  "returns the stored role for $user in $board",
  async ({ user, board, role }) => {
    await expect(checkMemberRole(user, board)).resolves.toBe(role);
  }
);

it.each([false, true])(
  "returns only inserted members with transaction=%s",
  async (inTransaction) => {
    const before = await state();
    const members = [
      {
        id: "saved",
        userId: "user-new",
        boardId: "board-a",
        role: Role.member,
      },
      {
        id: "skipped",
        userId: "user-one",
        boardId: "board-a",
        role: Role.guest,
      },
    ];
    const result = inTransaction
      ? await db.transaction((tx) => bulkAddMembers(members, tx))
      : await bulkAddMembers(members);
    expect(result).toEqual([
      { id: "saved", userId: "user-new", role: Role.member },
    ]);
    const after = await state();
    expect(after.filter((row) => row.id !== "saved")).toEqual(before);
    expect(after.find((row) => row.id === "saved")).toMatchObject({
      user_id: "user-new",
      board_id: "board-a",
      role: Role.member,
    });
  }
);

it("returns an empty list without inserting an empty batch", async () => {
  const before = await state();
  await expect(bulkAddMembers([])).resolves.toEqual([]);
  expect(await state()).toEqual(before);
});

it("limits the production role query to indexed user and board grants", async () => {
  const plan = await explainQuery(client, () =>
    checkMemberRole("user-one", "board-a")
  );
  expect(plan).not.toEqual(
    expect.arrayContaining([
      expect.stringMatching(/\bSCAN (?:member|team_member|board)(?: USING|$)/),
    ])
  );
  expect(plan).toEqual(
    expect.arrayContaining([
      expect.stringMatching(
        /SEARCH member USING (?:COVERING )?INDEX .*\(board_id=\? AND user_id=\?\)/
      ),
      expect.stringMatching(/SEARCH board USING INDEX .*\(id=\?\)/),
      expect.stringMatching(
        /SEARCH team_member USING (?:COVERING )?INDEX .*\(team_id=\? AND user_id=\?\)/
      ),
    ])
  );
});
