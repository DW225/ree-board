import { verifySession } from "@/lib/dal";
import { createUser, getUserBySupabaseId } from "@/lib/db/user";
import { createClient } from "@/lib/utils/supabase/server";
import { getAuthenticatedUser } from "./getAuthenticatedUser";

jest.mock("@/lib/db/user", () => ({
  createUser: jest.fn(),
  getUserBySupabaseId: jest.fn(),
}));
jest.mock("@/lib/utils/supabase/server", () => ({ createClient: jest.fn() }));
jest.mock("next/navigation", () => ({
  redirect: () => {
    throw new Error("Redirected");
  },
}));
jest.mock("nanoid", () => ({ nanoid: () => "generated-user" }));

it.each([
  { anonymous: true, internalGuest: false, expectedGuest: true },
  { anonymous: false, internalGuest: true, expectedGuest: true },
  { anonymous: true, internalGuest: true, expectedGuest: true },
  { anonymous: false, internalGuest: false, expectedGuest: false },
])(
  "classifies anonymous=$anonymous and internalGuest=$internalGuest without writing",
  async ({ anonymous, internalGuest, expectedGuest }) => {
    jest.clearAllMocks();
    jest.mocked(createClient).mockResolvedValue({
      auth: {
        getUser: async () => ({
          data: { user: { id: "auth-user", is_anonymous: anonymous } },
          error: null,
        }),
      },
    } as unknown as Awaited<ReturnType<typeof createClient>>);
    jest.mocked(getUserBySupabaseId).mockResolvedValue({
      id: "local-user",
      name: "Local user",
      email: "user@example.invalid",
      supabase_id: "auth-user",
      isGuest: internalGuest,
      guestExpiresAt: null,
      createdAt: new Date(0),
    });
    expect(await verifySession()).toMatchObject({
      userId: "local-user",
      isGuest: expectedGuest,
    });
    expect(await getAuthenticatedUser()).toEqual({
      userId: "local-user",
      isGuest: expectedGuest,
    });
    expect(createUser).not.toHaveBeenCalled();
  }
);
