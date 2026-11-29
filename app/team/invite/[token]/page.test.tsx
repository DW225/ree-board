import { verifySession } from "@/lib/dal";
import { getTeamRole } from "@/lib/db/team";
import { getTeamInvitePreview } from "@/lib/db/teamLink";
import { joinTeamAction } from "@/lib/actions/team/link";
import { createClient } from "@/lib/utils/supabase/server";
import Page from "./page";

jest.mock("@/lib/dal", () => ({ verifySession: jest.fn() }));
jest.mock("@/components/team/JoinTeamForm", () => ({
  __esModule: true,
  default: () => null,
}));
jest.mock("@/lib/db/team", () => ({ getTeamRole: jest.fn() }));
jest.mock("@/lib/db/teamLink", () => ({ getTeamInvitePreview: jest.fn() }));
jest.mock("@/lib/actions/team/link", () => ({ joinTeamAction: jest.fn() }));
jest.mock("@/lib/utils/supabase/server", () => ({ createClient: jest.fn() }));
const getUser = jest.fn();
const params = Promise.resolve({ token: "p".repeat(24) });
beforeEach(() => {
  jest.clearAllMocks();
  jest
    .mocked(getTeamInvitePreview)
    .mockResolvedValue({ teamId: "team", teamName: "Product" });
  jest.mocked(getTeamRole).mockResolvedValue(null);
  jest.mocked(verifySession).mockResolvedValue({
    isAuth: true,
    userId: "actor",
    supabaseId: "auth-actor",
    isGuest: false,
  });
  jest
    .mocked(createClient)
    .mockResolvedValue({ auth: { getUser } } as unknown as Awaited<
      ReturnType<typeof createClient>
    >);
});
it.each([
  "signed-out",
  "anonymous",
  "local-guest",
  "registered",
  "existing-member",
])("projects %s without creating team membership", async (kind) => {
  getUser.mockResolvedValue({
    data: {
      user:
        kind === "signed-out"
          ? null
          : { id: "auth-actor", is_anonymous: kind === "anonymous" },
    },
  });
  if (kind === "local-guest")
    jest.mocked(verifySession).mockResolvedValue({
      isAuth: true,
      userId: "actor",
      supabaseId: "auth-actor",
      isGuest: true,
    });
  if (kind === "existing-member")
    jest.mocked(getTeamRole).mockResolvedValue("owner");
  const page = await Page({ params });
  const account =
    kind === "signed-out"
      ? "signed-out"
      : kind === "anonymous" || kind === "local-guest"
        ? "guest"
        : kind === "existing-member"
          ? "already-member"
          : "ready";
  expect(page).toMatchObject({
    props: {
      children: {
        props: { account, preview: { teamId: "team", teamName: "Product" } },
      },
    },
  });
  expect(joinTeamAction).not.toHaveBeenCalled();
  if (kind === "registered" || kind === "existing-member")
    expect(getTeamRole).toHaveBeenCalledWith("actor", "team");
});
it("shows an invalid token-gated preview without querying account or roster data", async () => {
  jest.mocked(getTeamInvitePreview).mockResolvedValue(null);
  expect(await Page({ params })).toMatchObject({
    props: { children: { props: { preview: null } } },
  });
  expect(createClient).not.toHaveBeenCalled();
  expect(getTeamRole).not.toHaveBeenCalled();
  expect(joinTeamAction).not.toHaveBeenCalled();
});
