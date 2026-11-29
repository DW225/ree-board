import RouteHeading from "@/components/common/RouteHeading";
import BoardListSkeleton from "@/components/home/BoardListSkeleton";
import { getCurrentUser, verifySession } from "@/lib/dal";
import type { Metadata } from "next";
import dynamic from "next/dynamic";
import { Suspense } from "react";

const DashboardSearch = dynamic(
  () => import("@/components/home/DashboardSearch")
);

export const metadata: Metadata = {
  title: "Your Boards",
  description: "View and manage all your retrospective boards",
};

const CreateBoardModal = dynamic(
  () => import("@/components/home/CreateBoardModal")
);
const BoardListWrapper = dynamic(
  () => import("@/components/home/BoardListWrapper")
);

export default async function Boards() {
  const [session, supabaseUser] = await Promise.all([
    verifySession(),
    getCurrentUser(),
  ]);

  const userID = session.userId;

  const fullName =
    (supabaseUser.user_metadata?.full_name as string | undefined) ??
    (supabaseUser.user_metadata?.name as string | undefined) ??
    supabaseUser.email?.split("@")[0] ??
    "";
  const firstName = fullName.split(" ")[0] || "there";
  const greeting = `Welcome back, ${firstName}`;

  return (
    <div className="min-h-screen bg-[#F8FAFC]">
      <main className="flex flex-col gap-6 px-12 py-10">
        <RouteHeading className="truncate text-[28px] font-bold text-[#0F172A]">
          {greeting}
        </RouteHeading>
        <DashboardSearch />
        <Suspense fallback={<BoardListSkeleton />}>
          <BoardListWrapper userId={userID} sessionIsGuest={session.isGuest} />
        </Suspense>
      </main>
      <CreateBoardModal userID={userID} />
    </div>
  );
}
