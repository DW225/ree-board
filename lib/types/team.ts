import type { User } from "@/lib/types/user";
import type {
  teamTable,
  teamMemberTable,
  teamInvitationTable,
} from "@/db/schema";
import type {
  TeamRole,
  TeamDeletionErrorCode,
  TeamErrorCode,
} from "@/lib/constants/team";
import type { Board } from "@/lib/types/board";

export type { TeamRole } from "@/lib/constants/team";
export type Team = typeof teamTable.$inferSelect;
export type TeamMember = typeof teamMemberTable.$inferSelect;
export type TeamInvitation = typeof teamInvitationTable.$inferSelect;
export type TeamWithRole = Team & { role: TeamRole };

export interface TeamMemberView {
  id: TeamMember["id"];
  userId: User["id"];
  username: string;
  role: TeamRole;
}

export interface TeamUserMatch {
  id: User["id"];
  name: User["name"];
  alreadyMember: boolean;
}

export interface TeamUserResolution {
  identifier: string;
  user: TeamUserMatch | null;
  ambiguous: boolean;
}

export interface TeamMembersAdded {
  added: number;
  alreadyMembers: number;
}

export interface TeamLinkView {
  id: TeamInvitation["id"];
  teamId: Team["id"];
  createdAt: Date;
  expiresAt: Date | null;
  creatorName: string | null;
}

export interface CreatedTeamLink {
  link: TeamLinkView;
  url: string;
}

export interface TeamInvitePreview {
  teamId: Team["id"];
  teamName: Team["name"];
}

export interface TeamJoinResult {
  teamId: Team["id"];
  alreadyMember: boolean;
}

export interface TeamDeletionPreview {
  teamId: Team["id"];
  teamName: string;
  boards: Pick<Board, "id" | "title" | "state">[];
}

export interface TeamDeletionInput {
  teamId: Team["id"];
  mode: "personal" | "delete";
  expectedBoardIds: Board["id"][];
  confirmationName?: string;
}

export interface TeamDeletionResult {
  mode: "personal" | "delete";
  boardCount: number;
}

export interface TeamDeletionSuccess<T> {
  success: true;
  data: T;
}
export interface TeamDeletionFailure {
  success: false;
  error: TeamDeletionErrorCode;
}
export type TeamDeletionActionResult<T> =
  TeamDeletionSuccess<T> | TeamDeletionFailure;

export type TeamActionResult<T> =
  { success: true; data: T } | { success: false; error: TeamErrorCode };
