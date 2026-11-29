import type { User } from "@/lib/types/user";
import type { Team } from "@/lib/types/team";
import type { memberTable } from "@/db/schema";
import type { Role } from "@/lib/constants/role";
import type { TeamRole } from "@/lib/constants/team";

export type NewMember = typeof memberTable.$inferInsert;
export type Member = typeof memberTable.$inferSelect;

export interface BoardMemberView {
  id: Member["id"] | null;
  userId: User["id"];
  username: string;
  email: string;
  role: Role;
  directRole: Role | null;
  teamRole: TeamRole | null;
  teamId: Team["id"] | null;
  teamName: string | null;
}

export type MemberSignal = Omit<BoardMemberView, "email">;
