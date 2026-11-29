import type { Board } from "@/lib/types/board";
import { Role } from "@/lib/constants/role";
import { verifySession } from "@/lib/dal";
import { getBoardAccessAction } from "@/lib/actions/member/action";
import { fetchPostsByBoardID } from "@/lib/db/post";
import { fetchTasks } from "@/lib/db/task";
import { fetchUserVotedPost } from "@/lib/db/vote";
import dynamic from "next/dynamic";
import { redirect } from "next/navigation";

// Critical path components
const BoardGrid = dynamic(() => import("@/components/board/BoardGrid"));
const AnonymousModeProvider = dynamic(
  () => import("@/components/board/AnonymousModeProvider")
);
const PostProvider = dynamic(() => import("@/components/board/PostProvider"));
const RTLProvider = dynamic(() => import("@/components/board/RTLProvider"));
const PostChannel = dynamic(
  () => import("@/components/board/PostChannelComponent")
);

// Secondary features - lazy load with loading states
const AvatarStack = dynamic(
  () => import("@/components/board/AvatarStack").then((mod) => mod.AvatarStack),
  {
    loading: () => (
      <div className="flex -space-x-2">
        <div className="w-8 h-8 rounded-full bg-gray-200 animate-pulse" />
        <div className="w-8 h-8 rounded-full bg-gray-200 animate-pulse" />
        <div className="w-8 h-8 rounded-full bg-gray-200 animate-pulse" />
      </div>
    ),
  }
);

const MemberManageModalComponent = dynamic(
  () => import("@/components/board/MemberManageModalComponent"),
  {
    loading: () => (
      <div className="flex -space-x-2">
        <div className="w-8 h-8 rounded-full bg-gray-200 animate-pulse" />
        <div className="w-8 h-8 rounded-full bg-gray-200 animate-pulse" />
        <div className="w-8 h-8 rounded-full bg-gray-200 animate-pulse" />
      </div>
    ),
  }
);

const SortButton = dynamic(() => import("@/components/board/SortButton"), {
  loading: () => (
    <div className="w-10 h-10 rounded-md bg-gray-200 animate-pulse" />
  ),
});

const LinkButton = dynamic(
  () => import("@/components/board/MagicLink/LinkButton"),
  {
    loading: () => (
      <div className="w-10 h-10 rounded-md bg-gray-200 animate-pulse" />
    ),
  }
);

interface BoardContentWrapperProps {
  boardId: Board["id"];
}

/**
 * Server component wrapper that fetches board data and renders the full board content.
 * This allows the board to be streamed independently using Suspense while showing
 * a skeleton placeholder.
 */
export default async function BoardContentWrapper({
  boardId,
}: Readonly<BoardContentWrapperProps>) {
  // Verify session using centralized DAL
  const session = await verifySession();

  // Use userId directly from session
  const userID = session.userId;

  const access = await getBoardAccessAction(boardId);
  if (!access) redirect("/board");
  const [posts, actions] = await Promise.all([
    fetchPostsByBoardID(boardId),
    fetchTasks(boardId),
  ]);

  const votedPosts = await fetchUserVotedPost(userID);

  const { role, members } = access;

  const viewOnly = role === Role.guest;
  const hasManagePermission = role === Role.owner;

  const initialData = {
    role,
    posts,
    members,
    votedPosts,
    actions,
  };

  return (
    <RTLProvider boardId={boardId}>
      <AnonymousModeProvider>
        <PostProvider key={boardId} initials={initialData} boardId={boardId}>
          <PostChannel
            boardId={boardId}
            userId={userID}
            initials={initialData}
          />
          <div className="container mx-auto w-full max-w-full px-4">
            <div className="flex flex-wrap items-center justify-end gap-3 py-3">
              {viewOnly && (
                <p className="mr-auto text-sm text-slate-600">
                  <span className="font-medium text-slate-900">
                    Read-only board
                  </span>
                  <span className="ml-2">
                    You can view posts. Ask the board owner for edit access.
                  </span>
                </p>
              )}
              <MemberManageModalComponent
                boardId={boardId}
                viewOnly={!hasManagePermission}
              >
                <AvatarStack />
              </MemberManageModalComponent>
              <SortButton className="shrink-0" />
              {hasManagePermission && (
                <LinkButton boardId={boardId} className="shrink-0" />
              )}
            </div>
            <BoardGrid boardId={boardId} viewOnly={viewOnly} userId={userID} />
          </div>
        </PostProvider>
      </AnonymousModeProvider>
    </RTLProvider>
  );
}
