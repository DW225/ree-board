"use server";

import {
  addTeamMember,
  createTeam,
  findTeamUser,
  fetchTeams,
  leaveTeam,
  removeTeamMember,
  renameTeam,
  updateTeamMemberRole,
} from "@/lib/db/team";
import type { Team, TeamWithRole, TeamActionResult } from "@/lib/types/team";
import { getUserByUserID } from "@/lib/db/user";
import type { User } from "@/lib/types/user";
import { emailSchema } from "@/lib/utils/validation";
import {
  TeamIdSchema,
  TeamNameSchema,
  TeamRoleSchema,
} from "@/lib/utils/validation/team";
import { z } from "zod";
import { TeamOperationError } from "@/lib/db/teamError";
import { teamResult } from "./result";
import { actionWithAuth } from "../actionWithAuth";

const teamInput = z.strictObject({ teamId: TeamIdSchema });
const memberInput = teamInput.extend({ userId: TeamIdSchema });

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
