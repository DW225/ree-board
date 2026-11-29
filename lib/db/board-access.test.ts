import type { User } from "@/lib/types/user";
import type { Board } from "@/lib/types/board";
import * as schema from "@/db/schema";
import { Role } from "@/lib/constants/role";
import { verifySession } from "@/lib/dal";
import { fetchBoards, fetchBoardsWhereUserIsAdmin } from "@/lib/db/board";
import { db } from "@/lib/db/client";
import * as members from "@/lib/db/member";
import { rbacMemberOnly, rbacWithAuth } from "@/lib/actions/actionWithAuth";
import type * as TestDatabase from "@/tests/helpers/database";
import { pushSQLiteSchema } from "drizzle-kit/api";
import { eq } from "drizzle-orm";
import { explainQuery } from "@/tests/helpers/query-plan";

jest.mock("@/lib/db/client", () =>
  jest
    .requireActual<typeof TestDatabase>("@/tests/helpers/database")
    .createTestDatabase()
);
jest.mock("@/lib/dal", () => ({ verifySession: jest.fn() }));
jest.mock("@/lib/utils/logger", () => ({ logger: { debug: jest.fn() } }));
jest.mock("nanoid", () => ({ nanoid: () => crypto.randomUUID() }));

const client = db.$client;
const directState = async () =>
  (await client.execute("SELECT * FROM member ORDER BY id")).rows;

it.each([
  {
    name: "board list",
    query: () => fetchBoards("team-owner"),
    directIndex: /SEARCH member USING (?:COVERING )?INDEX .*\(user_id=\?/,
    teamIndex: /SEARCH team_member USING (?:COVERING )?INDEX .*\(user_id=\?/,
  },
  {
    name: "owner list",
    query: () => fetchBoardsWhereUserIsAdmin("team-owner"),
    directIndex: /SEARCH member USING (?:COVERING )?INDEX .*\(user_id=\?/,
    teamIndex: /SEARCH team_member USING (?:COVERING )?INDEX .*\(user_id=\?/,
  },
  {
    name: "roster",
    query: () => members.fetchEffectiveBoardMembers("team-board"),
    directIndex: /SEARCH member USING (?:COVERING )?INDEX .*\(board_id=\?/,
    teamIndex: /SEARCH team_member USING (?:COVERING )?INDEX .*\(team_id=\?/,
  },
])(
  "uses scoped source indexes for the production $name query",
  async ({ query, directIndex, teamIndex }) => {
    const plan = await explainQuery(client, query);
    expect(plan).not.toEqual(
      expect.arrayContaining([
        expect.stringMatching(
          /\bSCAN (?:member|team_member|board)(?: USING|$)/
        ),
      ])
    );
    expect(plan).toEqual(
      expect.arrayContaining([
        expect.stringMatching(directIndex),
        expect.stringMatching(teamIndex),
        expect.stringMatching(
          /SEARCH board USING INDEX .*\((?:id|team_id)=\?\)/
        ),
      ])
    );
  }
);

beforeAll(async () => {
  const setup = await pushSQLiteSchema(schema, db);
  await setup.apply();
  await client.execute("PRAGMA foreign_keys = ON");
});

beforeEach(async () => {
  await client.executeMultiple(`
    DELETE FROM board; DELETE FROM team; DELETE FROM user;
    INSERT INTO user (id, name, email, supabase_id, is_guest) VALUES
      ('team-member', 'Team member', 'member@example.invalid', 'auth-member', 0),
      ('team-owner', 'Team owner', 'owner@example.invalid', 'auth-owner', 0),
      ('direct-owner', 'Direct owner', 'direct-owner@example.invalid', 'auth-direct-owner', 0),
      ('outside-member', 'Outside member', 'outside@example.invalid', 'auth-outside', 0),
      ('unrelated-user', 'Unrelated user', 'unrelated@example.invalid', 'auth-unrelated', 0),
      ('anonymous-user', 'Anonymous user', 'guest@example.invalid', 'auth-guest', 1),
      ('corrupt-guest', 'Corrupt guest', 'corrupt@example.invalid', 'auth-corrupt', 1);
    INSERT INTO team (id, name) VALUES ('product', 'Product'), ('unrelated-team', 'Unrelated');
    INSERT INTO team_member (id, team_id, user_id, role) VALUES
      ('team-member-row', 'product', 'team-member', 'member'),
      ('team-owner-row', 'product', 'team-owner', 'owner'),
      ('direct-owner-team-row', 'product', 'direct-owner', 'member'),
      ('unrelated-row', 'unrelated-team', 'unrelated-user', 'owner'),
      ('guest-team-row', 'product', 'anonymous-user', 'owner'),
      ('corrupt-team-row', 'product', 'corrupt-guest', 'owner');
    INSERT INTO board (id, title, state, visibility, team_id) VALUES
      ('team-board', 'Team board', 0, 'team', 'product'),
      ('private-board', 'Private board', 0, 'private', NULL),
      ('other-team-board', 'Other team board', 0, 'team', 'unrelated-team'),
      ('legacy-label', 'Normalized legacy label', 0, 'private', NULL);
    INSERT INTO member (id, user_id, board_id, role) VALUES
      ('member-direct', 'team-member', 'team-board', 2),
      ('owner-direct', 'direct-owner', 'team-board', 0),
      ('outside-direct', 'outside-member', 'team-board', 1),
      ('guest-direct', 'anonymous-user', 'team-board', 0);
  `);
  jest.mocked(verifySession).mockResolvedValue({
    isAuth: true,
    userId: "team-owner",
    supabaseId: "auth-owner",
    isGuest: false,
  });
});

it.each<[User["id"], Board["id"], Role | null]>([
  ["team-member", "team-board", Role.member],
  ["team-owner", "team-board", Role.owner],
  ["direct-owner", "team-board", Role.owner],
  ["outside-member", "team-board", Role.member],
  ["team-member", "private-board", null],
  ["team-owner", "private-board", null],
  ["team-owner", "other-team-board", null],
  ["team-owner", "legacy-label", null],
  ["anonymous-user", "team-board", Role.guest],
  ["corrupt-guest", "team-board", null],
  ["unrelated-user", "team-board", null],
  ["missing-user", "team-board", null],
  ["team-owner", "missing-board", null],
])(
  "resolves the strongest valid grant for %s on %s",
  async (userId, boardId, role) => {
    const before = await directState();
    expect(await members.checkMemberRole(userId, boardId)).toBe(role);
    expect(await directState()).toEqual(before);
  }
);

it("lists each authorized board once and includes inherited ownership", async () => {
  expect(await fetchBoards("team-member")).toEqual([
    expect.objectContaining({ id: "team-board", role: Role.member }),
  ]);
  expect(await fetchBoards("team-owner")).toEqual([
    expect.objectContaining({ id: "team-board", role: Role.owner }),
  ]);
  expect(await fetchBoardsWhereUserIsAdmin("team-owner")).toEqual([
    expect.objectContaining({ id: "team-board" }),
  ]);
  expect(await fetchBoardsWhereUserIsAdmin("direct-owner")).toEqual([
    expect.objectContaining({ id: "team-board" }),
  ]);
  expect(await fetchBoardsWhereUserIsAdmin("team-member")).toEqual([]);
  expect(await fetchBoardsWhereUserIsAdmin("anonymous-user")).toEqual([]);
  expect(await fetchBoards("anonymous-user")).toEqual([
    expect.objectContaining({ id: "team-board", role: Role.guest }),
  ]);
  expect(await fetchBoards("corrupt-guest")).toEqual([]);
  expect(await fetchBoards("missing-user")).toEqual([]);
});

it("projects one effective roster row per person and keeps direct-only queries separate", async () => {
  const before = await directState();
  const roster = await members.fetchEffectiveBoardMembers("team-board");
  expect(roster).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        id: "member-direct",
        userId: "team-member",
        role: Role.member,
        directRole: Role.guest,
        teamRole: "member",
        teamId: "product",
        teamName: "Product",
      }),
      expect.objectContaining({
        id: null,
        userId: "team-owner",
        role: Role.owner,
        directRole: null,
        teamRole: "owner",
      }),
      expect.objectContaining({
        id: "outside-direct",
        userId: "outside-member",
        role: Role.member,
        directRole: Role.member,
        teamRole: null,
        teamId: null,
        teamName: null,
      }),
      expect.objectContaining({
        id: "guest-direct",
        userId: "anonymous-user",
        role: Role.guest,
        directRole: Role.owner,
        teamRole: null,
      }),
    ])
  );
  expect(roster).toHaveLength(5);
  expect(new Set(roster.map(({ userId }) => userId)).size).toBe(5);
  expect(await members.fetchMembersByBoardID("team-board")).toHaveLength(4);
  expect(await directState()).toEqual(before);
});

it("removes inherited grants while retaining independent direct grants", async () => {
  await client.execute("DELETE FROM team_member WHERE team_id = 'product'");
  expect(await members.checkMemberRole("team-owner", "team-board")).toBeNull();
  expect(await members.checkMemberRole("team-member", "team-board")).toBe(
    Role.guest
  );
  expect(await members.checkMemberRole("direct-owner", "team-board")).toBe(
    Role.owner
  );
  expect(await members.checkMemberRole("outside-member", "team-board")).toBe(
    Role.member
  );
  expect(await fetchBoards("team-owner")).toEqual([]);
});

it("rechecks grants in the caller's write transaction", async () => {
  await db.transaction(async (trx) => {
    await trx
      .delete(schema.teamMemberTable)
      .where(eq(schema.teamMemberTable.teamId, "product"));
    expect(
      await members.checkMemberRole("team-owner", "team-board", trx)
    ).toBeNull();
    expect(
      await members.checkMemberRole("outside-member", "team-board", trx)
    ).toBe(Role.member);
    expect(
      await members.fetchEffectiveBoardMembers("team-board", trx)
    ).toHaveLength(4);
  });
});

it("lets inherited owners pass RBAC and rejects temporary guest mutations", async () => {
  const action = jest.fn(async (userId: User["id"], role: Role) => ({
    userId,
    role,
  }));
  await expect(rbacWithAuth("team-board", action, Role.owner)).resolves.toEqual(
    { userId: "team-owner", role: Role.owner }
  );
  jest.mocked(verifySession).mockResolvedValue({
    isAuth: true,
    userId: "anonymous-user",
    supabaseId: "auth-guest",
    isGuest: true,
  });
  await expect(rbacWithAuth("team-board", action)).rejects.toThrow();
  await expect(rbacMemberOnly("team-board", action)).resolves.toEqual({
    userId: "anonymous-user",
    role: Role.guest,
  });
});

it("uses session guest status to block inherited access even with an inconsistent local flag", async () => {
  jest.mocked(verifySession).mockResolvedValue({
    isAuth: true,
    userId: "team-owner",
    supabaseId: "auth-owner",
    isGuest: true,
  });
  const action = jest.fn(async (_userId: User["id"], role: Role) => role);
  await expect(rbacMemberOnly("team-board", action)).rejects.toThrow();
  await client.execute(
    "INSERT INTO member (id, user_id, board_id, role) VALUES ('inconsistent-direct', 'team-owner', 'team-board', 0)"
  );
  await expect(rbacWithAuth("team-board", action)).rejects.toThrow();
  await expect(rbacMemberOnly("team-board", action)).resolves.toBe(Role.guest);
});

it("honors an anonymous session flag in role and board-list queries", async () => {
  expect(
    await members.checkMemberRole("team-owner", "team-board", undefined, true)
  ).toBeNull();
  expect(await fetchBoards("team-owner", true)).toEqual([]);
  expect(await fetchBoardsWhereUserIsAdmin("direct-owner", true)).toEqual([]);
  expect(
    await members.checkMemberRole("direct-owner", "team-board", undefined, true)
  ).toBe(Role.guest);
  expect(await fetchBoards("direct-owner", true)).toEqual([
    expect.objectContaining({ id: "team-board", role: Role.guest }),
  ]);
});
