import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import NavBar from "@/components/common/NavBar";
import BoardList from "@/components/home/BoardList";
import HomeProvider from "@/components/home/HomeProvider";
import CreateBoardModal from "@/components/home/CreateBoardModal";
import TeamMembers from "@/components/team/TeamMembers";
import RouteHeading from "@/components/common/RouteHeading";
import TeamSettings from "@/components/team/TeamSettings";
import TeamInviteLinks from "@/components/team/TeamInviteLinks";
import { verifySession } from "@/lib/dal";
import { fetchBoards } from "@/lib/db/board";
import { fetchTeams, fetchTeamMembers, getTeamRole } from "@/lib/db/team";
import { listTeamLinks } from "@/lib/db/teamLink";
import { TeamIdSchema } from "@/lib/utils/validation/team";

export const metadata: Metadata = { title: "Team" };
interface TeamPageProps {
  params: Promise<{ teamId: string }>;
  searchParams: Promise<{ view?: string }>;
}
export default async function TeamPage({
  params,
  searchParams,
}: Readonly<TeamPageProps>) {
  const session = await verifySession();
  if (session.isGuest)
    return (
      <>
        <NavBar />
        <div className="space-y-4 p-6">
          <h1 className="text-3xl font-bold">Team</h1>
          <p>
            A registered account is required for teams. Upgrade your account
            from your profile.
          </p>
          <Link href="/profile" className="underline">
            Open profile
          </Link>
        </div>
      </>
    );
  const parsed = TeamIdSchema.safeParse((await params).teamId);
  if (!parsed.success || !(await getTeamRole(session.userId, parsed.data)))
    notFound();
  const team = (await fetchTeams(session.userId)).find(
    (item) => item.id === parsed.data
  );
  if (!team) notFound();
  const requested = (await searchParams).view;
  const view =
    requested === "members" || requested === "settings" ? requested : "boards";
  const boards =
    view === "boards"
      ? (await fetchBoards(session.userId, session.isGuest)).filter(
          (board) => board.visibility === "team" && board.teamId === team.id
        )
      : [];
  const members = view === "members" ? await fetchTeamMembers(team.id) : [];
  const links =
    view === "settings" && team.role === "owner"
      ? await listTeamLinks(team.id, session.userId, session.isGuest)
      : [];
  return (
    <>
      <NavBar />
      <div className="mx-auto max-w-7xl space-y-6 p-6 sm:p-10">
        <Link
          href="/team"
          className="text-sm text-slate-600 underline underline-offset-4"
        >
          All teams
        </Link>
        <RouteHeading
          key={team.id}
          className="break-words text-3xl font-bold text-slate-900"
        >
          {team.name}
        </RouteHeading>
        <p className="text-sm text-slate-600">
          {team.role === "owner" ? "Owner" : "Member"}
        </p>
        <nav
          aria-label="Team views"
          className="flex flex-wrap gap-2 border-b border-slate-200 pb-3"
        >
          {(["boards", "members", "settings"] as const).map((item) => (
            <Link
              key={item}
              href={`/team/${team.id}?view=${item}`}
              aria-current={view === item ? "page" : undefined}
              className={`rounded-md px-4 py-2 text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-900 ${view === item ? "bg-slate-900 text-white" : "text-slate-600 hover:bg-slate-200"}`}
            >
              {item === "boards"
                ? "Boards"
                : item === "members"
                  ? "Members"
                  : "Settings"}
            </Link>
          ))}
        </nav>
        {view === "boards" && (
          <section aria-label="Team boards">
            <HomeProvider initialBoards={boards} teamId={team.id}>
              <BoardList teamId={team.id} canCreate={team.role === "owner"} />
            </HomeProvider>
            {team.role === "owner" && (
              <CreateBoardModal
                key={team.id}
                userID={session.userId}
                initialTeamId={team.id}
              />
            )}
          </section>
        )}
        {view === "members" && (
          <TeamMembers
            key={team.id}
            team={team}
            initialMembers={members}
            currentUserId={session.userId}
          />
        )}
        {view === "settings" && (
          <div className="space-y-10">
            <TeamSettings key={team.id} team={team} />
            {team.role === "owner" && (
              <TeamInviteLinks key={team.id} team={team} initialLinks={links} />
            )}
          </div>
        )}
      </div>
    </>
  );
}
