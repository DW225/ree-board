import { TEAM_ERROR_MESSAGES } from "@/lib/constants/team";
import { Role } from "@/lib/constants/role";
import type { User } from "@/lib/types/user";
import type { Member } from "@/lib/types/member";
import {
  addMember,
  membersSignal,
  updateMemberRole,
} from "@/lib/signal/memberSignals";
import type { Post } from "@/lib/types/post";
import type { Board, NewBoard } from "@/lib/types/board";
import type {
  TeamDeletionActionResult,
  TeamDeletionPreview,
  TeamDeletionResult,
} from "@/lib/types/team";

export const createBoardAction = async (board: NewBoard) => {
  await request("create-board", board);
  return board.id;
};

export const updateBoardAction = async (
  boardId: Board["id"],
  details: Partial<
    Pick<Board, "title" | "description" | "visibility" | "teamId">
  >
) => {
  const response = await fetch("/mock/board-settings", {
    method: "POST",
    body: JSON.stringify({ boardId, ...details }),
  });
  if (!response.ok) throw new Error("Mock board update failed");
  return response.json();
};
export const deleteBoardAction = () =>
  Promise.reject(new Error("Board deletion is outside this fixture"));

export const getOwnedTeamsAction = async () => {
  const response = await fetch("/mock/owned-teams");
  if (!response.ok) throw new Error("Could not load teams. Please try again.");
  return { success: true, data: await response.json() };
};
export const createTeamAction = async (raw: unknown) => {
  const response = await fetch("/mock/create-team", {
    method: "POST",
    body: JSON.stringify(raw),
  });
  if (!response.ok) throw new Error("Could not create team. Please try again.");
  return { success: true, data: await response.json() };
};

export const joinTeamAction = async (raw: unknown) => {
  const response = await fetch("/mock/join-team", {
    method: "POST",
    body: JSON.stringify(raw),
  });
  if (!response.ok) return { success: false, error: "invalid_invitation" };
  return { success: true, data: await response.json() };
};

async function request(name: string, body: unknown) {
  const response = await fetch(`/mock/${name}`, {
    method: "POST",
    body: JSON.stringify(body),
  });
  if (!response.ok) throw new Error(`Mock ${name} failed`);
}
export async function UpdatePostContentAction(
  id: string,
  _boardId: string,
  content: string
) {
  const response = await fetch("/mock/save", { method: "POST", body: content });
  if (!response.ok) throw new Error("Mock save failed");
  localStorage.setItem(id, content);
}
export const CreatePostAction = async (post: Post) => {
  await request("create", post);
  return {
    ...post,
    content: post.content.trim(),
    createdAt: new Date(),
    updatedAt: new Date(),
  };
};
export const DeletePostAction = (id: string) => request("delete", id);
export const UpdatePostTypeAction = (
  id: string,
  _boardId: string,
  type: Post["type"]
) => request("type", { id, type });
export const MergePostsAction = () =>
  Promise.reject(new Error("Merge persistence is outside this fixture"));
export const authedPostActionStateUpdate = (action: unknown) =>
  request("status", action);
export const authedPostAssign = (action: unknown) => request("assign", action);
export const UpVotePostAction = (id: string) => request("vote", id);
export const DownVotePostAction = (id: string) => request("vote", id);

export const authedCreateAction = (action: unknown) =>
  request("create-task", action);

export const upgradeGuestAccount = () =>
  Promise.resolve({ success: true, needsOtp: true });
export const verifyGuestUpgradeOTP = () =>
  Promise.resolve({ success: false, error: "Mock verification only" });
export const getBoardsWhereUserIsAdminAction = async () =>
  (await fetch("/mock/boards")).json();
const candidateNames = new Map<User["id"], string>();
export const getMembersFromBoardWithExclusionAction = async (
  boardId: Board["id"]
) => {
  const candidates: { userId: User["id"]; username: string }[] = await (
    await fetch("/mock/members", { method: "POST", body: boardId })
  ).json();
  for (const member of candidates)
    candidateNames.set(member.userId, member.username);
  return candidates;
};
export const getBoardAccessAction = () =>
  Promise.resolve({
    role: Role.owner,
    members: membersSignal.peek(),
  });
interface MockImportResult {
  imported: number;
  skipped: number;
  members: Pick<Member, "id" | "userId" | "role">[];
}
interface MockRoleResult {
  ok: boolean;
  member?: Pick<Member, "id" | "userId" | "role">;
  error?: string;
}
export const bulkImportMembersAction = async (
  boardId: Board["id"],
  sourceBoardId: Board["id"],
  userIds: User["id"][]
) => {
  const response = await fetch("/mock/import", {
    method: "POST",
    body: JSON.stringify({ boardId, sourceBoardId, userIds }),
  });
  if (!response.ok) throw new Error("Mock import failed");
  const result: MockImportResult = await response.json();
  for (const member of result.members)
    addMember({
      ...member,
      username: candidateNames.get(member.userId) ?? member.userId,
      directRole: member.role,
      teamRole: null,
      teamId: null,
      teamName: null,
    });
  return result;
};

export const updateMemberRoleAction = async (
  boardId: Board["id"],
  userId: User["id"],
  role: Role
) => {
  const response = await fetch("/mock/member-role", {
    method: "POST",
    body: JSON.stringify({ boardId, userId, role }),
  });
  if (!response.ok) throw new Error("Mock role update failed");
  const result: MockRoleResult = await response.json();
  if (result.ok && result.member)
    updateMemberRole(result.member.id, result.member.role);
  return result;
};
export const findUserByEmailAction = () =>
  Promise.reject(new Error("Invite is outside this fixture"));
export const addMemberToBoardAction = () =>
  Promise.reject(new Error("Invite is outside this fixture"));
export const removeMemberFromBoardAction = () =>
  Promise.reject(new Error("Removal is outside this fixture"));

async function teamRequest(name: string, raw: unknown) {
  const response = await fetch(`/mock/${name}`, {
    method: "POST",
    body: JSON.stringify(raw),
  });
  if (!response.ok) {
    const value: { error?: string } = await response.json();
    throw new Error(
      value.error ?? "Could not complete the action. Please try again."
    );
  }
  return response.json();
}
async function teamOperation(name: string, raw: unknown) {
  try {
    return { success: true, data: await teamRequest(name, raw) };
  } catch (cause) {
    const error =
      Object.entries(TEAM_ERROR_MESSAGES).find(
        ([, message]) => cause instanceof Error && cause.message === message
      )?.[0] ?? "internal";
    return { success: false, error };
  }
}
export const renameTeamAction = (raw: unknown) =>
  teamOperation("rename-team", raw);
export const leaveTeamAction = (raw: unknown) =>
  teamOperation("leave-team", raw);
export const findTeamUserAction = (raw: unknown) =>
  teamOperation("find-team-user", raw);
export const addTeamMemberAction = (raw: unknown) =>
  teamOperation("add-team-member", raw);
export const searchTeamUsersAction = async (raw: unknown) => {
  const result = await teamOperation("search-team-users", raw);
  // Let the consumer render before tests inspect the outcome of a delayed response.
  requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      globalThis.dispatchEvent(
        new CustomEvent("mock-team-search-settled", { detail: raw })
      );
    })
  );
  return result;
};
export const resolveTeamUsersAction = (raw: unknown) =>
  teamOperation("resolve-team-users", raw);
export const addTeamMembersAction = (raw: unknown) =>
  teamOperation("add-team-members", raw);
export const removeTeamMemberAction = (raw: unknown) =>
  teamOperation("remove-team-member", raw);
export const updateTeamMemberRoleAction = (raw: unknown) =>
  teamOperation("team-member-role", raw);
export const createTeamLinkAction = (raw: unknown) =>
  teamOperation("create-team-link", raw);
export const revokeTeamLinkAction = (raw: unknown) =>
  teamOperation("revoke-team-link", raw);
export const previewTeamDeletionAction = (
  raw: unknown
): Promise<TeamDeletionActionResult<TeamDeletionPreview>> =>
  teamRequest("preview-team-deletion", raw);
export const deleteTeamAction = (
  raw: unknown
): Promise<TeamDeletionActionResult<TeamDeletionResult>> =>
  teamRequest("delete-team", raw);
