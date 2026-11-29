import * as schema from "@/db/schema";
import { pushSQLiteSchema } from "drizzle-kit/api";
import type * as TestDatabase from "@/tests/helpers/database";
/// <reference types="jest" />
import { POST as routePOST } from "./route";
import { db } from "@/lib/db/client";
import { getUserBySupabaseId } from "@/lib/db/user";
import { createClient } from "@/lib/utils/supabase/server";

jest.mock("@/lib/db/user", () => ({ getUserBySupabaseId: jest.fn() }));
jest.mock("@/lib/utils/supabase/server", () => ({ createClient: jest.fn() }));
jest.mock("nanoid", () => ({ nanoid: () => "unused" }));
jest.mock("@/lib/db/client", () =>
  jest
    .requireActual<typeof TestDatabase>("@/tests/helpers/database")
    .createTestDatabase()
);
const mockCreateTokenRequest = jest.fn();
jest.mock("ably", () => ({
  Rest: jest.fn(() => ({
    auth: { createTokenRequest: mockCreateTokenRequest },
  })),
}));

const originalKey = process.env.ABLY_API_KEY;
beforeAll(async () => {
  process.env.ABLY_API_KEY = "test-only";
  const setup = await pushSQLiteSchema(schema, db);
  await setup.apply();
  await db.insert(schema.userTable).values([
    {
      id: "actor",
      name: "Actor",
      email: "actor@example.invalid",
      supabase_id: "supabase-actor",
    },
    {
      id: "other-user",
      name: "Other",
      email: "other@example.invalid",
      supabase_id: "other",
    },
  ]);
});
afterAll(() => {
  if (originalKey === undefined) delete process.env.ABLY_API_KEY;
  else process.env.ABLY_API_KEY = originalKey;
});
beforeEach(async () => {
  jest.clearAllMocks();
  await db.$client.executeMultiple(
    "PRAGMA foreign_keys=OFF; DELETE FROM member; DELETE FROM board; DELETE FROM team_member; DELETE FROM team; UPDATE user SET is_guest = 0;"
  );
  jest.mocked(createClient).mockResolvedValue({
    auth: {
      getUser: async () => ({
        data: { user: { id: "supabase-actor" } },
        error: null,
      }),
    },
  } as unknown as Awaited<ReturnType<typeof createClient>>);
  jest
    .mocked(getUserBySupabaseId)
    .mockResolvedValue({ id: "actor" } as Awaited<
      ReturnType<typeof getUserBySupabaseId>
    >);
  mockCreateTokenRequest.mockResolvedValue({ signed: true });
});

it("grants only subscribe for each permitted board, for all board roles", async () => {
  await db.$client.executeMultiple(`
    INSERT INTO member(id, board_id, user_id, role) VALUES (hex(randomblob(16)), 'owned', 'actor', 0), (hex(randomblob(16)), 'joined', 'actor', 1), (hex(randomblob(16)), 'readonly', 'actor', 2);
    INSERT INTO member(id, board_id, user_id, role) VALUES (hex(randomblob(16)), 'private', 'other-user', 0), (hex(randomblob(16)), 'invalid-role', 'actor', 99);
  `);
  expect((await POST()).status).toBe(200);
  expect(mockCreateTokenRequest).toHaveBeenCalledWith({
    capability: {
      "board:owned": ["subscribe"],
      "board:joined": ["subscribe"],
      "board:readonly": ["subscribe"],
    },
    clientId: "actor",
    ttl: 60_000,
  });
});

it.each(["*", "board:*", "foo:bar", "bad\nboard", "board\n", "", "bad board"])(
  "does not grant unsafe board ID %j",
  async (boardId) => {
    await db.$client.execute({
      sql: "INSERT INTO member(id, board_id, user_id, role) VALUES (hex(randomblob(16)), ?, 'actor', 1)",
      args: [boardId],
    });
    expect((await POST()).status).toBe(403);
    expect(mockCreateTokenRequest).not.toHaveBeenCalled();
  }
);

it("rejects users without memberships and reevaluates removed access", async () => {
  await db.$client.execute(
    "INSERT INTO member(id, board_id, user_id, role) VALUES (hex(randomblob(16)), 'joined', 'actor', 1)"
  );
  expect((await POST()).status).toBe(200);
  mockCreateTokenRequest.mockClear();
  await db.$client.execute("DELETE FROM member");
  expect((await POST()).status).toBe(403);
  expect(mockCreateTokenRequest).not.toHaveBeenCalled();
});

it("rejects unauthenticated users", async () => {
  jest.mocked(createClient).mockResolvedValue({
    auth: { getUser: async () => ({ data: { user: null }, error: null }) },
  } as unknown as Awaited<ReturnType<typeof createClient>>);
  expect((await POST()).status).toBe(401);
  expect(mockCreateTokenRequest).not.toHaveBeenCalled();
});

it("rejects a missing internal account", async () => {
  jest.mocked(getUserBySupabaseId).mockResolvedValue(undefined);
  expect((await POST()).status).toBe(401);
  expect(mockCreateTokenRequest).not.toHaveBeenCalled();
});

async function POST() {
  await db.$client.execute(
    "INSERT OR IGNORE INTO board (id, title, state) SELECT DISTINCT board_id, 'Fixture board', 0 FROM member"
  );
  await db.$client.execute("PRAGMA foreign_keys=ON");
  return routePOST();
}

it.each([false, true])(
  "uses registered/null and anonymous/null classification for inherited boards (%s)",
  async (anonymous) => {
    await db.$client
      .executeMultiple(`UPDATE user SET is_guest = NULL WHERE id = 'actor';
    INSERT INTO team (id, name) VALUES ('team', 'Product');
    INSERT INTO team_member (id, team_id, user_id, role) VALUES ('owner-team', 'team', 'actor', 'owner');
    INSERT INTO board (id, title, state, visibility, team_id) VALUES ('team-board', 'Team', 0, 'team', 'team');`);
    jest.mocked(createClient).mockResolvedValue({
      auth: {
        getUser: async () => ({
          data: { user: { id: "supabase-actor", is_anonymous: anonymous } },
          error: null,
        }),
      },
    } as unknown as Awaited<ReturnType<typeof createClient>>);
    expect((await POST()).status).toBe(anonymous ? 403 : 200);
    if (!anonymous)
      expect(mockCreateTokenRequest).toHaveBeenCalledWith(
        expect.objectContaining({
          capability: { "board:team-board": ["subscribe"] },
          ttl: 60_000,
        })
      );
  }
);
