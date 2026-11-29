import { db } from "@/lib/db/client";
import { createClient } from "@/lib/utils/supabase/server";
import type * as TestDatabase from "@/tests/helpers/database";
import { seedInheritedBoardOwner } from "@/tests/helpers/board-fixtures";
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
beforeAll(() => seedInheritedBoardOwner(db));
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
