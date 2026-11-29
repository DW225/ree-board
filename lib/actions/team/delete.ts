"use server";

import {
  deleteTeam,
  previewTeamDeletion,
  TeamDeletionError,
} from "@/lib/db/teamDeletion";
import type {
  TeamDeletionActionResult,
  TeamDeletionFailure,
  TeamDeletionPreview,
  TeamDeletionResult,
} from "@/lib/types/team";
import {
  TeamDeletionInputSchema,
  TeamIdSchema,
} from "@/lib/utils/validation/team";
import { z } from "zod";
import { actionWithAuth } from "../actionWithAuth";

function failure(cause: unknown): TeamDeletionFailure {
  return {
    success: false,
    error: cause instanceof TeamDeletionError ? cause.code : "internal",
  };
}
export async function previewTeamDeletionAction(
  raw: unknown
): Promise<TeamDeletionActionResult<TeamDeletionPreview>> {
  return actionWithAuth<TeamDeletionActionResult<TeamDeletionPreview>>(
    async (actorId, session) => {
      try {
        const data = z.strictObject({ teamId: TeamIdSchema }).safeParse(raw);
        if (!data.success) return { success: false, error: "invalid_input" };
        return {
          success: true,
          data: await previewTeamDeletion(
            data.data.teamId,
            actorId,
            session.isGuest
          ),
        };
      } catch (cause) {
        return failure(cause);
      }
    }
  );
}
export async function deleteTeamAction(
  raw: unknown
): Promise<TeamDeletionActionResult<TeamDeletionResult>> {
  return actionWithAuth<TeamDeletionActionResult<TeamDeletionResult>>(
    async (actorId, session) => {
      try {
        const data = TeamDeletionInputSchema.safeParse(raw);
        if (!data.success) return { success: false, error: "invalid_input" };
        return {
          success: true,
          data: await deleteTeam(data.data, actorId, session.isGuest),
        };
      } catch (cause) {
        return failure(cause);
      }
    }
  );
}
