"use server";

import {
  addTeamMember,
  addTeamMembers,
  searchTeamUsers,
  resolveTeamUsers,
  createTeam,
  findTeamUser,
  fetchTeams,
  leaveTeam,
  removeTeamMember,
  renameTeam,
  updateTeamMemberRole,
} from "@/lib/db/team";
import type {
  Team,
  TeamWithRole,
  TeamActionResult,
  TeamUserMatch,
  TeamUserResolution,
  TeamMembersAdded,
} from "@/lib/types/team";
import { getUserByUserID } from "@/lib/db/user";
import type { User } from "@/lib/types/user";
import { emailSchema } from "@/lib/utils/validation";
import {
  TeamIdSchema,
  TeamNameSchema,
  TeamRoleSchema,
  SearchTeamUsersSchema,
  ResolveTeamUsersSchema,
  AddTeamMembersSchema,
} from "@/lib/utils/validation/team";
import { z } from "zod";
import { TeamOperationError } from "@/lib/db/teamError";
import { teamResult } from "./result";
import { actionWithAuth } from "../actionWithAuth";

const teamInput = z.strictObject({ teamId: TeamIdSchema });
const memberInput = teamInput.extend({ userId: TeamIdSchema });

export async function searchTeamUsersAction(
  raw: unknown
): Promise<TeamActionResult<TeamUserMatch[]>> {
  return actionWithAuth((actorId, session) =>
    teamResult(async () => {
      const data = SearchTeamUsersSchema.parse(raw);
      return searchTeamUsers(data.teamId, data.query, actorId, session.isGuest);
    })
  );
}

export async function resolveTeamUsersAction(
  raw: unknown
): Promise<TeamActionResult<TeamUserResolution[]>> {
  return actionWithAuth((actorId, session) =>
    teamResult(async () => {
      const data = ResolveTeamUsersSchema.parse(raw);
      return resolveTeamUsers(data.teamId, data.list, actorId, session.isGuest);
    })
  );
}

export async function addTeamMembersAction(
  raw: unknown
): Promise<TeamActionResult<TeamMembersAdded>> {
  return actionWithAuth((actorId, session) =>
    teamResult(async () => {
      const data = AddTeamMembersSchema.parse(raw);
      return addTeamMembers(
        data.teamId,
        data.userIds,
        actorId,
        session.isGuest
      );
    })
  );
}

export async function createTeamAction(
  raw: unknown
): Promise<TeamActionResult<Pick<Team, "id">>> {
  return actionWithAuth((actorId, session) =>
    teamResult(async () => {
      const data = z.strictObject({ name: TeamNameSchema }).parse(raw);
      return createTeam(data.name, actorId, session.isGuest);
    })
  );
}

export async function renameTeamAction(
  raw: unknown
): Promise<TeamActionResult<void>> {
  return actionWithAuth((actorId, session) =>
    teamResult(async () => {
      const data = teamInput.extend({ name: TeamNameSchema }).parse(raw);
      return renameTeam(data.teamId, data.name, actorId, session.isGuest);
    })
  );
}

export async function findTeamUserAction(
  raw: unknown
): Promise<TeamActionResult<Pick<User, "id" | "name"> | null>> {
  return actionWithAuth((actorId, session) =>
    teamResult(async () => {
      const data = teamInput.extend({ email: emailSchema }).parse(raw);
      return findTeamUser(data.teamId, data.email, actorId, session.isGuest);
    })
  );
}

export async function addTeamMemberAction(
  raw: unknown
): Promise<TeamActionResult<void>> {
  return actionWithAuth((actorId, session) =>
    teamResult(async () => {
      const data = memberInput.parse(raw);
      return addTeamMember(data.teamId, data.userId, actorId, session.isGuest);
    })
  );
}

export async function updateTeamMemberRoleAction(
  raw: unknown
): Promise<TeamActionResult<void>> {
  return actionWithAuth((actorId, session) =>
    teamResult(async () => {
      const data = memberInput.extend({ role: TeamRoleSchema }).parse(raw);
      return updateTeamMemberRole(
        data.teamId,
        data.userId,
        data.role,
        actorId,
        session.isGuest
      );
    })
  );
}

export async function removeTeamMemberAction(
  raw: unknown
): Promise<TeamActionResult<void>> {
  return actionWithAuth((actorId, session) =>
    teamResult(async () => {
      const data = memberInput.parse(raw);
      return removeTeamMember(
        data.teamId,
        data.userId,
        actorId,
        session.isGuest
      );
    })
  );
}

export async function leaveTeamAction(
  raw: unknown
): Promise<TeamActionResult<void>> {
  return actionWithAuth((actorId, session) =>
    teamResult(async () => {
      const data = teamInput.parse(raw);
      return leaveTeam(data.teamId, actorId, session.isGuest);
    })
  );
}

export async function getOwnedTeamsAction(): Promise<
  TeamActionResult<TeamWithRole[]>
> {
  return actionWithAuth((userId, session) =>
    teamResult(async () => {
      const user = await getUserByUserID(userId);
      if (session.isGuest || !user || user.isGuest)
        throw new TeamOperationError("registered_required");
      return (await fetchTeams(userId)).filter(({ role }) => role === "owner");
    })
  );
}
