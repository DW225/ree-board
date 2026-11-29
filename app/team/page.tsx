import type { Metadata } from "next";
import Link from "next/link";
import NavBar from "@/components/common/NavBar";
import CreateTeamDialog from "@/components/team/CreateTeamDialog";
import { verifySession } from "@/lib/dal";
import { fetchTeams } from "@/lib/db/team";

export const metadata: Metadata = { title: "Teams" };
export default async function TeamsPage() {
  const session = await verifySession();
  if (session.isGuest)
    return (
      <>
        <NavBar />
        <div className="mx-auto max-w-5xl space-y-4 p-6 sm:p-10">
          <h1 className="text-3xl font-bold text-slate-900">Teams</h1>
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
  const teams = await fetchTeams(session.userId);
  return (
    <>
      <NavBar />
      <div className="mx-auto max-w-5xl space-y-6 p-6 sm:p-10">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <h1 className="text-3xl font-bold text-slate-900">Teams</h1>
          <CreateTeamDialog />
        </div>
        <p className="text-slate-600">
          Share retrospective boards with your team.
        </p>
        <output className="block text-sm text-slate-600">
          {teams.length
            ? `${teams.length} teams loaded.`
            : "No teams yet. Create a team to share boards."}
        </output>
        <ul className="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white empty:hidden">
          {teams.map((team) => (
            <li key={team.id}>
              <Link
                href={`/team/${team.id}`}
                className="flex flex-wrap items-center justify-between gap-3 rounded-xl p-5 underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-900"
              >
                <span className="min-w-0 flex-1 basis-40 break-words font-semibold text-slate-900">
                  {team.name}
                </span>
                <span className="text-sm text-slate-600">
                  {team.role === "owner" ? "Owner" : "Member"}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      </div>
    </>
  );
}
