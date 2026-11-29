import "server-only";

import { boardTable, memberTable, teamTable } from "@/db/schema";
import { Role } from "@/lib/constants/role";
import { TEAM_DELETION_ERROR_MESSAGES } from "@/lib/constants/team";
import type { TeamDeletionErrorCode } from "@/lib/constants/team";
import type { Transaction } from "@/lib/types/db";
import type {
  Team,
  TeamDeletionInput,
  TeamDeletionPreview,
  TeamDeletionResult,
} from "@/lib/types/team";
import type { User } from "@/lib/types/user";
import { eq, sql } from "drizzle-orm";
import { nanoid } from "nanoid";
import { db } from "./client";
import { requireTeamOwner } from "./team";

export class TeamDeletionError extends Error {
  constructor(readonly code: TeamDeletionErrorCode) {
    super(TEAM_DELETION_ERROR_MESSAGES[code]);
  }
}
async function requireDeletionOwner(
  actorId: User["id"],
  teamId: Team["id"],
  trx: Transaction,
  sessionIsGuest: boolean
) {
  try {
    await requireTeamOwner(actorId, teamId, trx, sessionIsGuest);
  } catch (cause) {
    if (
      cause instanceof Error &&
      cause.message === "Team owner access is required."
    )
      throw new TeamDeletionError("owner_required");
    if (
      cause instanceof Error &&
      cause.message === "A registered account is required for teams."
    )
      throw new TeamDeletionError("registered_required");
    throw cause;
  }
}

async function readPreview(
  teamId: Team["id"],
  trx: Transaction
): Promise<TeamDeletionPreview> {
  const [team] = await trx
    .select({ teamId: teamTable.id, teamName: teamTable.name })
    .from(teamTable)
    .where(eq(teamTable.id, teamId))
    .limit(1);
  if (!team) throw new TeamDeletionError("not_found");
  const boards = await trx
    .select({
      id: boardTable.id,
      title: boardTable.title,
      state: boardTable.state,
    })
    .from(boardTable)
    .where(eq(boardTable.teamId, teamId))
    .orderBy(boardTable.id);
  return { ...team, boards };
}
export async function previewTeamDeletion(
  teamId: Team["id"],
  actorId: User["id"],
  sessionIsGuest: boolean
): Promise<TeamDeletionPreview> {
  return db.transaction(async (trx) => {
    await requireDeletionOwner(actorId, teamId, trx, sessionIsGuest);
    return readPreview(teamId, trx);
  });
}
export async function deleteTeam(
  input: TeamDeletionInput,
  actorId: User["id"],
  sessionIsGuest: boolean
): Promise<TeamDeletionResult> {
  return db.transaction(
    async (trx) => {
      await requireDeletionOwner(actorId, input.teamId, trx, sessionIsGuest);
      const preview = await readPreview(input.teamId, trx);
      const expected = new Set(input.expectedBoardIds);
      if (
        preview.boards.length !== input.expectedBoardIds.length ||
        preview.boards.some((board) => !expected.has(board.id))
      )
        throw new TeamDeletionError("stale_boards");
      if (
        input.mode === "delete" &&
        preview.boards.length > 0 &&
        input.confirmationName?.trim() !== preview.teamName
      )
        throw new TeamDeletionError("stale_name");
      if (input.mode === "personal") {
        const ownerGrant = trx
          .insert(memberTable)
          .values({
            id: sql.placeholder("id"),
            boardId: sql.placeholder("boardId"),
            userId: actorId,
            role: Role.owner,
          })
          .onConflictDoUpdate({
            target: [memberTable.boardId, memberTable.userId],
            set: { role: Role.owner },
          })
          .prepare();
        for (const board of preview.boards) {
          await ownerGrant.execute({ id: nanoid(), boardId: board.id });
        }
        await trx
          .update(boardTable)
          .set({ visibility: "private", teamId: null })
          .where(eq(boardTable.teamId, input.teamId));
      } else if (input.mode === "delete") {
        await trx.delete(boardTable).where(eq(boardTable.teamId, input.teamId));
      } else {
        throw new TeamDeletionError("invalid_input");
      }
      // Whole-team deletion removes all memberships, so no remaining Owner is required.
      await trx.delete(teamTable).where(eq(teamTable.id, input.teamId));
      return { mode: input.mode, boardCount: preview.boards.length };
    },
    { behavior: "immediate" }
  );
}
