import { TeamOperationError } from "./teamError";
import "server-only";

import {
  teamInvitationTable,
  teamMemberTable,
  teamTable,
  userTable,
} from "@/db/schema";
import type { TEAM_LINK_EXPIRATION_HOURS } from "@/lib/constants/team";
import type { Transaction } from "@/lib/types/db";
import type {
  Team,
  TeamInvitation,
  TeamInvitePreview,
  TeamJoinResult,
  TeamLinkView,
} from "@/lib/types/team";
import type { User } from "@/lib/types/user";
import { JoinTeamLinkSchema } from "@/lib/utils/validation/team";
import { and, eq, isNull, or, sql } from "drizzle-orm";
import type { SQLWrapper } from "drizzle-orm";
import { nanoid } from "nanoid";
import { createHash } from "node:crypto";
import { db } from "./client";
import { requireRegisteredTeamUser, requireTeamOwner } from "./team";

const hashToken = (token: string) =>
  createHash("sha256").update(token).digest("hex");
interface TeamLinkCreation {
  link: TeamLinkView;
  token: string;
}
function validLinkQuery(
  connection: typeof db | Transaction,
  tokenHash: string | SQLWrapper,
  now: number | SQLWrapper
) {
  return connection
    .select({ teamId: teamTable.id, teamName: teamTable.name })
    .from(teamInvitationTable)
    .innerJoin(teamTable, eq(teamTable.id, teamInvitationTable.teamId))
    .where(
      and(
        eq(teamInvitationTable.tokenHash, tokenHash),
        or(
          isNull(teamInvitationTable.expiresAt),
          sql`${teamInvitationTable.expiresAt} > ${now}`
        )
      )
    )
    .limit(1);
}
const previewQuery = validLinkQuery(
  db,
  sql.placeholder("tokenHash"),
  sql.placeholder("now")
).prepare();

export async function getTeamInvitePreview(
  token: string
): Promise<TeamInvitePreview | null> {
  const parsed = JoinTeamLinkSchema.safeParse({ token });
  if (!parsed.success) return null;
  const [preview] = await previewQuery.execute({
    tokenHash: hashToken(parsed.data.token),
    now: Math.floor(Date.now() / 1000),
  });
  return preview ?? null;
}

export async function createTeamLink(
  teamId: Team["id"],
  expirationHours: (typeof TEAM_LINK_EXPIRATION_HOURS)[number],
  actorId: User["id"],
  sessionIsGuest: boolean
): Promise<TeamLinkCreation> {
  return db.transaction(async (trx) => {
    await requireTeamOwner(actorId, teamId, trx, sessionIsGuest);
    const token = nanoid(24);
    const expiresAt =
      expirationHours === 0
        ? null
        : new Date(Date.now() + expirationHours * 3_600_000);
    const [link] = await trx
      .insert(teamInvitationTable)
      .values({
        id: nanoid(),
        teamId,
        tokenHash: hashToken(token),
        invitedBy: actorId,
        expiresAt,
      })
      .returning({
        id: teamInvitationTable.id,
        teamId: teamInvitationTable.teamId,
        createdAt: teamInvitationTable.createdAt,
        expiresAt: teamInvitationTable.expiresAt,
      });
    const [creator] = await trx
      .select({ name: userTable.name })
      .from(userTable)
      .where(eq(userTable.id, actorId))
      .limit(1);
    return { link: { ...link, creatorName: creator?.name ?? null }, token };
  });
}

export async function listTeamLinks(
  teamId: Team["id"],
  actorId: User["id"],
  sessionIsGuest: boolean
): Promise<TeamLinkView[]> {
  return db.transaction(async (trx) => {
    await requireTeamOwner(actorId, teamId, trx, sessionIsGuest);
    return trx
      .select({
        id: teamInvitationTable.id,
        teamId: teamInvitationTable.teamId,
        createdAt: teamInvitationTable.createdAt,
        expiresAt: teamInvitationTable.expiresAt,
        creatorName: userTable.name,
      })
      .from(teamInvitationTable)
      .leftJoin(userTable, eq(userTable.id, teamInvitationTable.invitedBy))
      .where(eq(teamInvitationTable.teamId, teamId));
  });
}

export async function revokeTeamLink(
  teamId: Team["id"],
  linkId: TeamInvitation["id"],
  actorId: User["id"],
  sessionIsGuest: boolean
): Promise<void> {
  await db.transaction(async (trx) => {
    await requireTeamOwner(actorId, teamId, trx, sessionIsGuest);
    const deleted = await trx
      .delete(teamInvitationTable)
      .where(
        and(
          eq(teamInvitationTable.teamId, teamId),
          eq(teamInvitationTable.id, linkId)
        )
      )
      .returning({ id: teamInvitationTable.id });
    if (!deleted.length) throw new TeamOperationError("link_not_found");
  });
}

export async function joinTeam(
  token: string,
  actorId: User["id"],
  sessionIsGuest: boolean
): Promise<TeamJoinResult> {
  return db.transaction(async (trx) => {
    await requireRegisteredTeamUser(actorId, trx, sessionIsGuest);
    const [link] = await validLinkQuery(
      trx,
      hashToken(token),
      Math.floor(Date.now() / 1000)
    );
    if (!link) throw new TeamOperationError("invalid_invitation");
    const added = await trx
      .insert(teamMemberTable)
      .values({
        id: nanoid(),
        teamId: link.teamId,
        userId: actorId,
        role: "member",
      })
      .onConflictDoNothing({
        target: [teamMemberTable.teamId, teamMemberTable.userId],
      })
      .returning({ id: teamMemberTable.id });
    return { teamId: link.teamId, alreadyMember: added.length === 0 };
  });
}
