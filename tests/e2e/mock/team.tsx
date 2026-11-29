import { useState } from "react";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import Navbar from "@/components/common/NavBar";
import CreateTeamDialog from "@/components/team/CreateTeamDialog";
import TeamMembers from "@/components/team/TeamMembers";
import TeamSettings from "@/components/team/TeamSettings";
import TeamInviteLinks from "@/components/team/TeamInviteLinks";
import BoardList from "@/components/home/BoardList";
import CreateBoardModal from "@/components/home/CreateBoardModal";
import HomeProvider from "@/components/home/HomeProvider";
import DashboardSearch from "@/components/home/DashboardSearch";
import type {
  Team,
  TeamLinkView,
  TeamMemberView,
  TeamWithRole,
} from "@/lib/types/team";
import type { BoardWithRole } from "@/lib/types/board";
import { BoardState } from "@/lib/constants/board";
import { Role } from "@/lib/constants/role";

const initialTeam: TeamWithRole = {
  id: "team",
  name: "Product",
  role: "owner",
  createdAt: new Date("2026-11-28"),
  updatedAt: new Date("2026-11-28"),
};
interface TeamData {
  team: TeamWithRole;
  members: TeamMemberView[];
  links: TeamLinkView[];
}
const otherOwner: TeamMemberView = {
  id: "second-owner",
  userId: "morgan",
  username: "Morgan",
  role: "owner",
};
export default function TeamFixture({
  params,
}: Readonly<{ params: URLSearchParams }>) {
  const [data, setData] = useState<TeamData>({
    team: {
      ...initialTeam,
      role: params.has("member") ? "member" : "owner",
      name: params.has("long") ? "Long team name ".repeat(7) : "Product",
    },
    members: [
      {
        id: "membership",
        userId: "alex",
        username: params.has("long") ? "Long member name ".repeat(7) : "Alex",
        role: "owner",
      },
      ...(params.has("second-owner") ? [otherOwner] : []),
    ],
    links: params.has("link")
      ? [
          {
            id: "existing-link",
            teamId: "team",
            createdAt: new Date("2026-11-28"),
            expiresAt: null,
            creatorName: "Alex",
          },
        ]
      : [],
  });
  const [view, setView] = useState("settings");
  const [scope, setScope] = useState("team");
  const makeBoard = (
    teamId: Team["id"] | null,
    title: string
  ): BoardWithRole => ({
    id: title,
    title,
    teamId,
    visibility: teamId ? "team" : "private",
    state: BoardState.active,
    role: Role.owner,
    creator: "alex",
    description: null,
    createdAt: new Date("2026-11-28"),
    updatedAt: new Date("2026-11-28"),
  });
  const [boards, setBoards] = useState([makeBoard("team", "Product board")]);
  const [serverStatus, setServerStatus] = useState("");
  const router = {
    bfcacheId: "team-ui-fixture",
    back() {},
    forward() {},
    prefetch() {},
    replace() {},
    push(url: string) {
      globalThis.history.pushState(null, "", url);
    },
    refresh() {
      fetch("/mock/team-data")
        .then((response) => (response.ok ? response.json() : null))
        .then((value: TeamData | null) => {
          if (value) setData(value);
        })
        .catch(() => setServerStatus("Fixture refresh failed"));
    },
  };
  return (
    <AppRouterContext.Provider value={router}>
      <div className="min-h-screen bg-[#F8FAFC]">
        <Navbar />
        <div className="mx-auto max-w-5xl space-y-6 p-6 sm:p-10">
          <div className="flex flex-wrap justify-between gap-3">
            <h1 className="min-w-0 break-words text-3xl font-bold text-slate-900">
              {data.team.name}
            </h1>
            <CreateTeamDialog />
          </div>
          <nav aria-label="Team views" className="flex flex-wrap gap-2">
            {["boards", "members", "settings"].map((item) => (
              <button
                key={item}
                className="rounded-md bg-slate-900 px-4 py-2 text-white"
                onClick={() => setView(item)}
              >
                {item[0].toUpperCase() + item.slice(1)}
              </button>
            ))}
          </nav>
          {view === "members" && (
            <TeamMembers
              key={data.team.id}
              team={data.team}
              initialMembers={data.members}
              currentUserId="alex"
            />
          )}
          {view === "settings" && (
            <>
              <TeamSettings key={data.team.id} team={data.team} />
              <TeamInviteLinks
                key={data.team.id}
                team={data.team}
                initialLinks={data.links}
              />
            </>
          )}
          {view === "boards" && (
            <>
              <nav aria-label="Board scope" className="flex flex-wrap gap-2">
                {["team", "other", "dashboard"].map((next) => (
                  <button
                    key={next}
                    className="rounded-md border px-4 py-2"
                    onClick={() => {
                      setScope(next);
                      setBoards([
                        makeBoard(
                          next === "dashboard" ? null : next,
                          next === "team"
                            ? "Product board"
                            : next === "other"
                              ? "Other board"
                              : "Dashboard board"
                        ),
                      ]);
                    }}
                  >
                    {next}
                  </button>
                ))}
                <button
                  className="rounded-md border px-4 py-2"
                  onClick={() =>
                    setBoards((current) =>
                      current.map((board) => ({ ...board }))
                    )
                  }
                >
                  Refresh same
                </button>
                <button
                  className="rounded-md border px-4 py-2"
                  onClick={() => setBoards([])}
                >
                  Refresh empty
                </button>
              </nav>
              {scope === "dashboard" && <DashboardSearch />}
              <HomeProvider
                initialBoards={boards}
                teamId={scope === "dashboard" ? undefined : scope}
              >
                <BoardList
                  teamId={scope === "dashboard" ? undefined : scope}
                  canCreate={data.team.role === "owner"}
                />
              </HomeProvider>
              <CreateBoardModal
                key={scope}
                userID="alex"
                initialTeamId={scope === "dashboard" ? undefined : scope}
              />
            </>
          )}
          <output>{serverStatus}</output>
        </div>
      </div>
    </AppRouterContext.Provider>
  );
}
