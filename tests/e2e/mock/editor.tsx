import MergePostDialog from "@/components/board/MergePostDialog";
import AnonymousModeProvider from "@/components/board/AnonymousModeProvider";
import BoardColumn from "@/components/board/BoardColumn";
import PostProvider, {
  BoardAccessContext,
} from "@/components/board/PostProvider";
import ImportMembersComponent from "@/components/board/ImportMembersComponent";
import MemberList from "@/components/board/MemberList";
import MemberManageModalComponent from "@/components/board/MemberManageModalComponent";
import MagicLinkManager from "@/components/board/MagicLink/MagicLinkManager";
import { GuestBanner } from "@/components/guest/GuestBanner";
import BoardList from "@/components/home/BoardList";
import CreateBoardModal from "@/components/home/CreateBoardModal";
import JoinTeamForm from "@/components/team/JoinTeamForm";
import type { TeamInviteAccountState } from "@/components/team/JoinTeamForm";
import DashboardSearch from "@/components/home/DashboardSearch";
import HomeProvider from "@/components/home/HomeProvider";
import type { BoardWithRole } from "@/lib/types/board";
import { BoardState } from "@/lib/constants/board";
import { boardViewModeSignal } from "@/lib/signal/boardSignals";
import { Button } from "@/components/ui/button";
import { Toaster } from "@/components/ui/sonner";
import {
  Sheet,
  SheetTrigger,
  SheetContent,
  SheetTitle,
  SheetDescription,
} from "@/components/ui/sheet";
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from "@/components/ui/select";
import {
  Tooltip,
  TooltipProvider,
  TooltipTrigger,
  TooltipContent,
} from "@/components/ui/tooltip";
import {
  AlertDialog,
  AlertDialogTrigger,
  AlertDialogContent,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogCancel,
  AlertDialogAction,
} from "@/components/ui/alert-dialog";
import { PostType } from "@/lib/constants/post";
import { Role } from "@/lib/constants/role";
import type { EnrichedPost } from "@/lib/signal/postSignals";
import { initializePostSignals } from "@/lib/signal/postSignals";
import { initializeMemberSignals } from "@/lib/signal/memberSignals";
import type { MemberSignal } from "@/lib/types/member";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { useState } from "react";
import { createRoot } from "react-dom/client";
import LoadingFixture from "./loading";
import TeamFixture from "./team";

const params = new URLSearchParams(location.search);
const guest = params.has("guest");
const post: EnrichedPost = {
  id: "mock-post",
  boardId: "mock",
  author: "mock-member",
  content: localStorage.getItem("mock-post") ?? "Migration baseline post",
  type: PostType.went_well,
  voteCount: 0,
  createdAt: new Date("2026-09-07T00:00:00Z"),
  updatedAt: new Date("2026-09-07T00:00:00Z"),
};
const markdown =
  "# Heading\n\n- One\n- Two\n\n[Link](https://example.com)\n\n> Quote\n\n```js\nconst value = 1;\n```\n\n| Column | Value |\n|---|---|\n| Table | Content |";
const posts = params.has("empty")
  ? []
  : [
      post,
      {
        ...post,
        id: "mock-task",
        type: PostType.action_item,
        content: markdown,
      },
    ];
initializePostSignals(posts, []);
const initials = {
  role: Role.owner,
  posts,
  members: [
    {
      id: "mock-membership",
      userId: "mock-member",
      username: "Test Member",
      directRole: Role.owner,
      teamRole: null,
      teamId: null,
      teamName: null,
      role: Role.owner,
    },
  ],
  votedPosts: [],
  actions: [],
};

/** Renders the board fixture used by browser interaction checks. */
function Editor() {
  const [role, setRole] = useState("member");
  const [deleted, setDeleted] = useState(false);
  return (
    <AnonymousModeProvider>
      <PostProvider initials={initials} boardId="mock">
        <main style={{ padding: 24, minHeight: 1800 }}>
          <nav style={{ display: "flex", gap: 16, marginBottom: 24 }}>
            <Sheet>
              <SheetTrigger asChild>
                <Button>Navigation</Button>
              </SheetTrigger>
              <SheetContent side="left">
                <SheetTitle>Navigation</SheetTitle>
                <SheetDescription>Test navigation</SheetDescription>
                <a href="#board">Board</a>
              </SheetContent>
            </Sheet>
            <Select value={role} onValueChange={setRole}>
              <SelectTrigger aria-label="Role" style={{ width: 140 }}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="member">Member</SelectItem>
                <SelectItem value="guest">Guest</SelectItem>
              </SelectContent>
            </Select>
            <TooltipProvider delayDuration={0}>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button variant="outline">Help</Button>
                </TooltipTrigger>
                <TooltipContent>Board help</TooltipContent>
              </Tooltip>
            </TooltipProvider>
            {!deleted && (
              <AlertDialog>
                <AlertDialogTrigger asChild>
                  <Button variant="destructive">Delete fixture</Button>
                </AlertDialogTrigger>
                <AlertDialogContent>
                  <AlertDialogTitle>Delete fixture?</AlertDialogTitle>
                  <AlertDialogDescription>
                    Delete this test item.
                  </AlertDialogDescription>
                  <AlertDialogCancel>Cancel</AlertDialogCancel>
                  <AlertDialogAction onClick={() => setDeleted(true)}>
                    Confirm
                  </AlertDialogAction>
                </AlertDialogContent>
              </AlertDialog>
            )}
          </nav>
          <div
            id="board"
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
              gap: 16,
            }}
          >
            <BoardColumn
              boardId="mock"
              title="Went Well"
              postType={PostType.went_well}
              viewOnly={guest}
              userId="mock-member"
            />
            <BoardColumn
              boardId="mock"
              title="Action Items"
              postType={PostType.action_item}
              viewOnly={guest}
              userId="mock-member"
            />
          </div>
          <Toaster />
        </main>
      </PostProvider>
    </AnonymousModeProvider>
  );
}
/** Tracks dialog closure so failed-merge checks can detect an unwanted close. */
function MergeFixture() {
  const [isOpen, setIsOpen] = useState(true);
  return (
    <>
      <MergePostDialog
        isOpen={isOpen}
        onClose={() => setIsOpen(false)}
        targetPost={{ ...post, type: Number(params.get("type")) as PostType }}
        sourcePost={{ ...post, id: "mock-source", content: "Second post" }}
        boardId="mock"
      />
      <Toaster />
    </>
  );
}

let fixture = <Editor />;
if (params.get("review") === "team") fixture = <TeamFixture params={params} />;
if (params.get("review") === "team-invite") {
  const requested = params.get("account");
  const account: TeamInviteAccountState =
    requested === "signed-out" ||
    requested === "guest" ||
    requested === "already-member"
      ? requested
      : "ready";
  fixture = (
    <AppRouterContext.Provider
      value={{
        bfcacheId: "team-invite-fixture",
        back() {},
        forward() {},
        refresh() {},
        push(url) {
          globalThis.history.pushState(null, "", url);
        },
        replace() {},
        prefetch() {},
      }}
    >
      <main className="flex min-h-screen items-center justify-center p-4">
        <JoinTeamForm
          token={"p".repeat(24)}
          preview={
            params.has("invalid")
              ? null
              : { teamId: "team", teamName: "Product" }
          }
          account={account}
        />
      </main>
      <Toaster />
    </AppRouterContext.Provider>
  );
}
if (params.get("review") === "merge") {
  fixture = <MergeFixture />;
} else if (params.get("review") === "expiration") {
  fixture = (
    <>
      <GuestBanner expiresAt={new Date(Date.now() + 30_000)} />
      <MagicLinkManager boardId="mock" viewOnly={false} />
      <Toaster />
    </>
  );
} else if (params.get("review") === "members") {
  fixture = (
    <>
      <ImportMembersComponent currentBoardId="mock" />
      <MemberList viewOnly searchTerm="" />
      <Toaster />
    </>
  );
} else if (params.get("review") === "member-roles") {
  const member: MemberSignal = {
    id: "alex-membership",
    userId: "alex",
    username: "Alex",
    directRole: Role.member,
    teamRole: params.has("access-refresh") ? "member" : null,
    teamId: params.has("access-refresh") ? "team" : null,
    teamName: params.has("access-refresh") ? "Product" : null,
    role: Role.member,
  };
  const roster = [...initials.members, member];
  initializeMemberSignals(roster);
  if (params.has("access-refresh")) {
    window.addEventListener("e2e-roster-unchanged", () =>
      initializeMemberSignals([...roster])
    );
    window.addEventListener("e2e-roster-inherited", () =>
      initializeMemberSignals([
        ...initials.members,
        { ...member, id: null, directRole: null },
      ])
    );
  }
  fixture = (
    <AppRouterContext.Provider
      value={{
        bfcacheId: "member-role-fixture",
        back() {},
        forward() {},
        refresh() {},
        push() {},
        replace() {},
        prefetch() {},
      }}
    >
      <MemberManageModalComponent boardId="mock" viewOnly={guest}>
        Members
      </MemberManageModalComponent>
      <Toaster />
    </AppRouterContext.Provider>
  );
}
if (params.get("review") === "board-settings") {
  const initialBoards: BoardWithRole[] = [
    {
      id: "board-settings-test01",
      title: "Saved board",
      description: "Saved notes",
      visibility: "private",
      teamId: null,
      state: BoardState.active,
      role: Role.owner,
      creator: "mock-member",
      createdAt: new Date("2026-09-07T00:00:00Z"),
      updatedAt: new Date("2026-09-07T00:00:00Z"),
    },
  ];
  boardViewModeSignal.value = params.get("view") === "list" ? "list" : "grid";
  if (params.has("current-team")) {
    initialBoards[0].visibility = "team";
    initialBoards[0].teamId = "current-team";
  }
  if (params.has("filters")) {
    initialBoards.push({
      ...initialBoards[0],
      id: "board-settings-test02",
      title: "Team board",
      visibility: "team",
      teamId: "owned-team",
    });
  }
  fixture = (
    <AppRouterContext.Provider
      value={{
        bfcacheId: "board-settings-fixture",
        back() {},
        forward() {},
        refresh() {},
        push() {},
        replace() {},
        prefetch() {},
      }}
    >
      <DashboardSearch />
      <HomeProvider initialBoards={initialBoards}>
        <BoardList />
      </HomeProvider>
      <CreateBoardModal userID="mock-member" />
      <Toaster />
    </AppRouterContext.Provider>
  );
}
if (params.get("review") === "loading") {
  boardViewModeSignal.value = params.get("view") === "list" ? "list" : "grid";
  fixture = <LoadingFixture params={params} />;
}
createRoot(document.getElementById("root")!).render(
  <AppRouterContext.Provider
    value={{
      bfcacheId: "fixture",
      back() {},
      forward() {},
      refresh() {},
      push() {},
      replace() {},
      prefetch() {},
    }}
  >
    <BoardAccessContext.Provider
      value={{
        role: Role.owner,
        refresh: async () => {},
        refreshAfterMutation: async () => {},
        hasAccess: true,
        revision: 0,
      }}
    >
      {fixture}
    </BoardAccessContext.Provider>
  </AppRouterContext.Provider>
);
