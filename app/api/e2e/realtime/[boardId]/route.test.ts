import * as schema from "@/db/schema";
import { db } from "@/lib/db/client";
import { createClient } from "@/lib/utils/supabase/server";
import type * as TestDatabase from "@/tests/helpers/database";
import { pushSQLiteSchema } from "drizzle-kit/api";
import { GET } from "./route";

jest.mock("@/lib/db/client", () =>
  jest
    .requireActual<typeof TestDatabase>("@/tests/helpers/database")
    .createTestDatabase()
);
jest.mock("@/lib/config/localE2e", () => ({
  validateLocalE2e: () => ({ relayOrigin: "http://relay.invalid" }),
}));
jest.mock("@/lib/utils/supabase/server", () => ({ createClient: jest.fn() }));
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
  "checks effective access with anonymous=%s on every local stream connection",
  async (anonymous) => {
    jest.mocked(createClient).mockResolvedValue({
      auth: {
        getUser: async () => ({
          data: { user: { id: "auth-actor", is_anonymous: anonymous } },
          error: null,
        }),
      },
    } as unknown as Awaited<ReturnType<typeof createClient>>);
    const fetch = jest
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response(""));
    try {
      const response = await GET(
        new Request("http://board.invalid/api/e2e/realtime/team-board"),
        { params: Promise.resolve({ boardId: "team-board" }) }
      );
      expect(response.status).toBe(anonymous ? 403 : 200);
      await response.text();
      expect(fetch).toHaveBeenCalledTimes(anonymous ? 0 : 1);
    } finally {
      fetch.mockRestore();
    }
  }
);
