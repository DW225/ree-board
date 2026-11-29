import * as schema from "@/db/schema";
import { db } from "@/lib/db/client";
import { createClient } from "@/lib/utils/supabase/server";
import type * as TestDatabase from "@/tests/helpers/database";
import { pushSQLiteSchema } from "drizzle-kit/api";
import { NextRequest } from "next/server";
import { GET, POST, DELETE } from "./route";

jest.mock("@/lib/db/client", () =>
  jest
    .requireActual<typeof TestDatabase>("@/tests/helpers/database")
    .createTestDatabase()
);
jest.mock("@/lib/utils/supabase/server", () => ({ createClient: jest.fn() }));
jest.mock("nanoid", () => ({ nanoid: () => crypto.randomUUID() }));
beforeAll(async () => {
  const setup = await pushSQLiteSchema(schema, db);
  await setup.apply();
  await db.$client
    .executeMultiple(`INSERT INTO user (id, name, email, supabase_id, is_guest) VALUES ('actor', 'Actor', 'actor@example.invalid', 'auth-actor', NULL);
    INSERT INTO team (id, name) VALUES ('team', 'Product');
    INSERT INTO team_member (id, team_id, user_id, role) VALUES ('team-owner', 'team', 'actor', 'owner');
    INSERT INTO board (id, title, state, visibility, team_id) VALUES ('team-board', 'Team', 0, 'team', 'team');`);
});
it.each([false, true])(
  "permits registered inherited owners and denies anonymous/null sessions (%s)",
  async (anonymous) => {
    jest.mocked(createClient).mockResolvedValue({
      auth: {
        getUser: async () => ({
          data: { user: { id: "auth-actor", is_anonymous: anonymous } },
          error: null,
        }),
      },
    } as unknown as Awaited<ReturnType<typeof createClient>>);
    const response = await GET(
      new NextRequest("http://board.invalid/api/board/team-board/links"),
      { params: Promise.resolve({ boardId: "team-board" }) }
    );
    expect(response.status).toBe(anonymous ? 403 : 200);
  }
);

it.each(["create", "revoke"])(
  "does not %s a persistent link after inherited ownership is revoked before the write",
  async (operation) => {
    await db.$client.execute(
      "INSERT OR IGNORE INTO team_member (id, team_id, user_id, role) VALUES ('team-owner', 'team', 'actor', 'owner')"
    );
    await db.$client.execute("DELETE FROM links");
    const [link] = await db
      .insert(schema.linksTable)
      .values({
        boardId: "team-board",
        token: "existing-invite-link",
        role: 1,
        creator: "actor",
      })
      .returning();
    jest.mocked(createClient).mockResolvedValue({
      auth: {
        getUser: async () => ({
          data: { user: { id: "auth-actor", is_anonymous: false } },
          error: null,
        }),
      },
    } as unknown as Awaited<ReturnType<typeof createClient>>);
    const before = (await db.$client.execute("SELECT * FROM links")).rows;
    const transaction = db.transaction.bind(db);
    const pending = jest
      .spyOn(db, "transaction")
      .mockImplementationOnce(async (callback, config) => {
        await db.$client.execute(
          "DELETE FROM team_member WHERE id = 'team-owner'"
        );
        return transaction(callback, config);
      });
    const consoleError = jest.spyOn(console, "error").mockImplementation();
    try {
      const request = new NextRequest(
        "http://board.invalid/api/board/team-board/links",
        {
          method: operation === "create" ? "POST" : "DELETE",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(
            operation === "create"
              ? { role: 1, expirationHours: 0 }
              : { linkId: link.id }
          ),
        }
      );
      const response = await (operation === "create" ? POST : DELETE)(request, {
        params: Promise.resolve({ boardId: "team-board" }),
      });
      expect(response.ok).toBe(false);
      expect((await db.$client.execute("SELECT * FROM links")).rows).toEqual(
        before
      );
    } finally {
      pending.mockRestore();
      consoleError.mockRestore();
    }
  }
);
