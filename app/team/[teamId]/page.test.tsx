import { renderToStaticMarkup } from "react-dom/server";
import { notFound } from "next/navigation";
import { verifySession } from "@/lib/dal";
import { fetchTeams, fetchTeamMembers, getTeamRole } from "@/lib/db/team";
import { fetchBoards } from "@/lib/db/board";
import { listTeamLinks } from "@/lib/db/teamLink";
import TeamPage from "./page";
import TeamsPage from "../page";
import TeamLayout from "../layout";
import type { Team, TeamWithRole } from "@/lib/types/team";
import type { BoardWithRole } from "@/lib/types/board";
import { Role } from "@/lib/constants/role";
import { BoardState } from "@/lib/constants/board";

jest.mock("@/lib/dal", () => ({ verifySession: jest.fn() }));
jest.mock("next/navigation", () => ({
  notFound: jest.fn(() => {
    throw new Error("NOT_FOUND");
  }),
}));
jest.mock("@/lib/db/team", () => ({
  fetchTeams: jest.fn(),
  fetchTeamMembers: jest.fn(),
  getTeamRole: jest.fn(),
}));
jest.mock("@/lib/db/board", () => ({ fetchBoards: jest.fn() }));
jest.mock("@/lib/db/teamLink", () => ({ listTeamLinks: jest.fn() }));
jest.mock(
  "@/components/common/NavBar",
  () =>
    function MockNavBar() {
      return <nav />;
    }
);
jest.mock(
  "@/components/team/CreateTeamDialog",
  () =>
    function MockCreateTeam() {
      return <button>Create team</button>;
    }
);
jest.mock(
  "@/components/team/TeamMembers",
  () =>
    function MockMembers() {
      return <div>Roster</div>;
    }
);
jest.mock(
  "@/components/team/TeamSettings",
  () =>
    function MockSettings() {
      return <div>Settings</div>;
    }
);
jest.mock(
  "@/components/team/TeamInviteLinks",
  () =>
    function MockLinks() {
      return <div>Links</div>;
    }
);
jest.mock("@/components/home/HomeProvider", () => ({
  __esModule: true,
  default: ({ initialBoards }: { initialBoards: BoardWithRole[] }) => (
    <output>{initialBoards.map((board) => board.title).join(",")}</output>
  ),
}));
jest.mock("@/components/home/BoardList", () => () => null);
jest.mock("@/components/home/CreateBoardModal", () => ({
  __esModule: true,
  default: ({ initialTeamId }: { initialTeamId: Team["id"] }) => (
    <div>Preselected {initialTeamId}</div>
  ),
}));
const team: TeamWithRole = {
  id: "team",
  name: "Product",
  role: "owner",
  createdAt: new Date(),
  updatedAt: new Date(),
};
const props = (view = "boards", teamId = "team") => ({
  params: Promise.resolve({ teamId }),
  searchParams: Promise.resolve({ view }),
});
beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(verifySession).mockResolvedValue({
    isAuth: true,
    userId: "actor",
    supabaseId: "external",
    isGuest: false,
  });
  jest.mocked(fetchTeams).mockResolvedValue([team]);
  jest.mocked(getTeamRole).mockResolvedValue("owner");
  jest.mocked(fetchTeamMembers).mockResolvedValue([]);
  jest.mocked(listTeamLinks).mockResolvedValue([]);
  jest.mocked(fetchBoards).mockResolvedValue([]);
});
it("shows empty teams for the verified user", async () => {
  jest.mocked(fetchTeams).mockResolvedValue([]);
  expect(renderToStaticMarkup(await TeamsPage())).toContain("No teams yet.");
  expect(fetchTeams).toHaveBeenCalledWith("actor");
});
it("propagates signed-out auth before team data is read", async () => {
  jest.mocked(verifySession).mockRejectedValue(new Error("SIGN_IN_REDIRECT"));
  await expect(TeamsPage()).rejects.toThrow("SIGN_IN_REDIRECT");
  await expect(TeamPage(props("members"))).rejects.toThrow("SIGN_IN_REDIRECT");
  expect(fetchTeams).not.toHaveBeenCalled();
  expect(fetchTeamMembers).not.toHaveBeenCalled();
  expect(fetchBoards).not.toHaveBeenCalled();
});
it("leaves the invitation route public in the shared shell without a nested main", () => {
  const html = renderToStaticMarkup(
    <TeamLayout>
      <p>Public invitation</p>
    </TeamLayout>
  );
  expect(html).toContain("Public invitation");
  expect(html).not.toContain("<main");
  expect(verifySession).not.toHaveBeenCalled();
});
it.each(["boards", "members", "settings"])(
  "keeps guests out of %s without a sign-in loop",
  async (view) => {
    jest.mocked(verifySession).mockResolvedValue({
      isAuth: true,
      userId: "actor",
      supabaseId: "external",
      isGuest: true,
    });
    const html = renderToStaticMarkup(await TeamPage(props(view)));
    expect(html).toContain("registered account is required");
    expect(html).toContain('href="/profile"');
    expect(fetchTeams).not.toHaveBeenCalled();
    expect(fetchTeamMembers).not.toHaveBeenCalled();
    expect(fetchBoards).not.toHaveBeenCalled();
    expect(listTeamLinks).not.toHaveBeenCalled();
  }
);
it("rejects another team's roster before reading it", async () => {
  jest.mocked(getTeamRole).mockResolvedValue(null);
  await expect(TeamPage(props("members", "other"))).rejects.toThrow(
    "NOT_FOUND"
  );
  expect(getTeamRole).toHaveBeenCalledWith("actor", "other");
  expect(fetchTeamMembers).not.toHaveBeenCalled();
  expect(notFound).toHaveBeenCalled();
});
it("passes only authorized selected-team boards and preselects that team for creation", async () => {
  const board: BoardWithRole = {
    id: "board",
    title: "Selected board",
    teamId: "team",
    visibility: "team",
    creator: "actor",
    role: Role.owner,
    state: BoardState.active,
    description: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
  jest.mocked(fetchBoards).mockResolvedValue([
    board,
    { ...board, id: "other", title: "Other team board", teamId: "other" },
    {
      ...board,
      id: "private",
      title: "Private board",
      visibility: "private",
      teamId: null,
    },
  ]);
  const html = renderToStaticMarkup(await TeamPage(props()));
  expect(html).toContain("Selected board");
  expect(html).not.toContain("Other team board");
  expect(html).not.toContain("Private board");
  expect(html).toContain("Preselected team");
});
it("hides creation and owner-only invitation reads from members", async () => {
  jest.mocked(fetchTeams).mockResolvedValue([{ ...team, role: "member" }]);
  expect(renderToStaticMarkup(await TeamPage(props()))).not.toContain(
    "Preselected"
  );
  await TeamPage(props("settings"));
  expect(listTeamLinks).not.toHaveBeenCalled();
});
