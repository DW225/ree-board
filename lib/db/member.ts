import {
  boardTable,
  memberTable,
  teamMemberTable,
  teamTable,
  userTable,
} from "@/db/schema";
import { Role } from "@/lib/constants/role";
import { TEAM_ROLES } from "@/lib/constants/team";
import type { TeamRole } from "@/lib/constants/team";
import type { Board } from "@/lib/types/board";
import type { Transaction } from "@/lib/types/db";
import type { BoardMemberView, NewMember, Member } from "@/lib/types/member";
import type { User } from "@/lib/types/user";
import {
  and,
  count,
  eq,
  inArray,
  isNotNull,
  isNull,
  ne,
  notExists,
  or,
  sql,
} from "drizzle-orm";
import { db, withDbRetry } from "./client";
import type { SQLWrapper } from "drizzle-orm";

export const addMember = (
  newMember: NewMember,
  actorId?: User["id"],
  sessionIsGuest = false
) => {
  const insert = async (connection: typeof db | Transaction) => {
    await connection.insert(memberTable).values({
      id: newMember.id,
      userId: newMember.userId,
      boardId: newMember.boardId,
      role: newMember.role,
    });
  };
  return actorId
    ? db.transaction(async (trx) => {
        if (
          (await checkMemberRole(
            actorId,
            newMember.boardId,
            trx,
            sessionIsGuest
          )) !== Role.owner
        )
          throw new Error("Board owner access is required.");
        await insert(trx);
      })
    : insert(db);
};

export const removeMember = (
  userID: User["id"],
  boardId: Board["id"],
  actorId: User["id"],
  sessionIsGuest = false
) => {
  return db.transaction(async (trx) => {
    if (
      (await checkMemberRole(actorId, boardId, trx, sessionIsGuest)) !==
      Role.owner
    )
      throw new Error("Board owner access is required.");
    const roster = await fetchEffectiveBoardMembers(boardId, trx);
    if (
      !roster.some(
        (member) =>
          member.teamRole === "owner" ||
          (member.userId !== userID && member.role === Role.owner)
      )
    )
      throw new Error("The board must have at least one owner.");
    await trx
      .delete(memberTable)
      .where(
        and(eq(memberTable.userId, userID), eq(memberTable.boardId, boardId))
      );
  });
};

/** Rechecks owner access and preserves the last owner in the write transaction. */
export const updateMemberRole = (
  userId: User["id"],
  boardId: Board["id"],
  role: Role,
  authenticatedUserId: User["id"],
  sessionIsGuest = false
) =>
  db.transaction(async (trx) => {
    const members = await trx
      .select({ userId: memberTable.userId, role: memberTable.role })
      .from(memberTable)
      .where(eq(memberTable.boardId, boardId));
    if (
      (await checkMemberRole(
        authenticatedUserId,
        boardId,
        trx,
        sessionIsGuest
      )) !== Role.owner
    ) {
      throw new Error("Board owner access is required.");
    }
    const member = members.find((entry) => entry.userId === userId);
    if (!member) throw new Error("Member not found");
    const roster = await fetchEffectiveBoardMembers(boardId, trx);
    if (
      member.role === Role.owner &&
      role !== Role.owner &&
      !roster.some(
        (entry) =>
          entry.teamRole === "owner" ||
          (entry.userId !== userId && entry.role === Role.owner)
      )
    ) {
      return {
        ok: false as const,
        error: "The board must have at least one owner.",
      };
    }

    const [updated] = await trx
      .update(memberTable)
      .set({ role, updatedAt: new Date() })
      .where(
        and(eq(memberTable.userId, userId), eq(memberTable.boardId, boardId))
      )
      .returning({
        id: memberTable.id,
        userId: memberTable.userId,
        role: memberTable.role,
      });
    return { ok: true as const, member: updated };
  });

const prepareFetchMembersByBoardID = db
  .select({
    id: memberTable.id,
    userId: memberTable.userId,
    role: memberTable.role,
    username: userTable.name,
    email: userTable.email,
    updatedAt: memberTable.updatedAt,
  })
  .from(memberTable)
  .innerJoin(userTable, eq(memberTable.userId, userTable.id))
  .where(eq(memberTable.boardId, sql.placeholder("boardId")))
  .prepare();

export const fetchMembersByBoardID = async (
  boardId: Board["id"],
  trx?: Transaction
) => {
  if (trx) {
    return await trx
      .select({
        id: memberTable.id,
        userId: memberTable.userId,
        role: memberTable.role,
        username: userTable.name,
        email: userTable.email,
        updatedAt: memberTable.updatedAt,
      })
      .from(memberTable)
      .innerJoin(userTable, eq(memberTable.userId, userTable.id))
      .where(eq(memberTable.boardId, boardId));
  }
  return await withDbRetry(() =>
    prepareFetchMembersByBoardID.execute({ boardId })
  );
};

export function effectiveBoardAccessQuery(
  userId: SQLWrapper | undefined,
  boardId?: SQLWrapper
) {
  const directGrants = db
    .select({
      userId: memberTable.userId,
      boardId: memberTable.boardId,
      role: sql<Role>`case when coalesce(${userTable.isGuest}, 0) != 0 then ${Role.guest} else ${memberTable.role} end`.as(
        "role"
      ),
      directId: sql<Member["id"] | null>`${memberTable.id}`.as("direct_id"),
      directRole: sql<Role | null>`${memberTable.role}`.as("direct_role"),
      teamRole: sql<TeamRole | null>`null`.as("team_role"),
    })
    .from(memberTable)
    .innerJoin(userTable, eq(userTable.id, memberTable.userId))
    .where(
      and(
        inArray(memberTable.role, [Role.owner, Role.member, Role.guest]),
        userId ? eq(memberTable.userId, userId) : undefined,
        boardId ? eq(memberTable.boardId, boardId) : undefined
      )
    );

  const teamGrants = db
    .select({
      userId: teamMemberTable.userId,
      boardId: boardTable.id,
      role: sql<Role>`case when ${teamMemberTable.role} = 'owner' then ${Role.owner} else ${Role.member} end`.as(
        "role"
      ),
      directId: sql<Member["id"] | null>`null`.as("direct_id"),
      directRole: sql<Role | null>`null`.as("direct_role"),
      teamRole: sql<TeamRole | null>`${teamMemberTable.role}`.as("team_role"),
    })
    .from(teamMemberTable)
    .innerJoin(teamTable, eq(teamTable.id, teamMemberTable.teamId))
    .innerJoin(
      boardTable,
      and(
        eq(boardTable.teamId, teamTable.id),
        eq(boardTable.visibility, "team")
      )
    )
    .innerJoin(userTable, eq(userTable.id, teamMemberTable.userId))
    .where(
      and(
        or(isNull(userTable.isGuest), eq(userTable.isGuest, false)),
        inArray(teamMemberTable.role, TEAM_ROLES),
        userId ? eq(teamMemberTable.userId, userId) : undefined,
        boardId ? eq(boardTable.id, boardId) : undefined
      )
    );

  const boardGrants = directGrants.unionAll(teamGrants).as("board_grants");

  // Lower role numbers have stronger permissions; keep direct and inherited sources separate.
  return db
    .select({
      userId: boardGrants.userId,
      boardId: boardGrants.boardId,
      role: sql<Role>`min(${boardGrants.role})`.as("role"),
      directId: sql<Member["id"] | null>`max(${boardGrants.directId})`.as(
        "direct_id"
      ),
      directRole: sql<Role | null>`max(${boardGrants.directRole})`.as(
        "direct_role"
      ),
      teamRole: sql<TeamRole | null>`max(${boardGrants.teamRole})`.as(
        "team_role"
      ),
    })
    .from(boardGrants)
    .groupBy(boardGrants.userId, boardGrants.boardId);
}

const effectiveBoardAccess = effectiveBoardAccessQuery(
  sql.placeholder("userId"),
  sql.placeholder("boardId")
).as("effective_board_access");

const memberRoleQuery = (connection: typeof db | Transaction) =>
  connection
    .select({
      role: sql<Role>`case when ${sql.placeholder("sessionIsGuest")} then ${Role.guest} else ${effectiveBoardAccess.role} end`,
    })
    .from(effectiveBoardAccess)
    .where(
      and(
        eq(effectiveBoardAccess.userId, sql.placeholder("userId")),
        eq(effectiveBoardAccess.boardId, sql.placeholder("boardId")),
        or(
          sql`not ${sql.placeholder("sessionIsGuest")}`,
          isNotNull(effectiveBoardAccess.directId)
        )
      )
    );

const prepareCheckMemberRole = memberRoleQuery(db).prepare();

export const checkMemberRole = async (
  userID: User["id"],
  boardId: Board["id"],
  trx?: Transaction,
  sessionIsGuest = false
) => {
  const params = {
    userId: userID,
    boardId,
    sessionIsGuest: Number(sessionIsGuest),
  };
  const member = trx
    ? await memberRoleQuery(trx).prepare().execute(params)
    : await withDbRetry(() => prepareCheckMemberRole.execute(params));
  return member.length > 0 ? member[0].role : null;
};

const rosterAccess = effectiveBoardAccessQuery(
  undefined,
  sql.placeholder("boardId")
).as("effective_board_access");

const effectiveMembersQuery = (connection: typeof db | Transaction) =>
  connection
    .select({
      id: rosterAccess.directId,
      userId: userTable.id,
      username: userTable.name,
      email: userTable.email,
      role: rosterAccess.role,
      directRole: rosterAccess.directRole,
      teamRole: rosterAccess.teamRole,
      teamId: teamTable.id,
      teamName: teamTable.name,
    })
    .from(rosterAccess)
    .innerJoin(userTable, eq(userTable.id, rosterAccess.userId))
    .innerJoin(boardTable, eq(boardTable.id, rosterAccess.boardId))
    .leftJoin(
      teamTable,
      and(eq(teamTable.id, boardTable.teamId), isNotNull(rosterAccess.teamRole))
    )
    .where(eq(rosterAccess.boardId, sql.placeholder("boardId")));

const prepareEffectiveBoardMembers = effectiveMembersQuery(db).prepare();

export const fetchEffectiveBoardMembers = async (
  boardId: Board["id"],
  trx?: Transaction
): Promise<BoardMemberView[]> =>
  await (trx
    ? effectiveMembersQuery(trx).prepare().execute({ boardId })
    : withDbRetry(() => prepareEffectiveBoardMembers.execute({ boardId })));

export const fetchMembersWithExclude = async (
  boardIds: Board["id"][],
  excludeBoardId: Board["id"]
) => {
  if (boardIds.length === 0) return [];

  const excludedMembers = effectiveBoardAccessQuery(
    undefined,
    sql`${excludeBoardId}`
  ).as("excludedMembers");

  const whereConditions = and(
    inArray(memberTable.boardId, boardIds),
    ne(memberTable.boardId, excludeBoardId),
    notExists(
      db
        .select()
        .from(excludedMembers)
        .where(eq(excludedMembers.userId, memberTable.userId))
    )
  );

  return await db
    .select({
      id: memberTable.id,
      userId: memberTable.userId,
      role: memberTable.role,
      username: userTable.name,
      email: userTable.email,
      boardId: memberTable.boardId,
      boardTitle: boardTable.title,
    })
    .from(memberTable)
    .innerJoin(userTable, eq(memberTable.userId, userTable.id))
    .innerJoin(boardTable, eq(memberTable.boardId, boardTable.id))
    .where(whereConditions);
};

export function newMemberRows(
  connection: typeof db | Transaction,
  members: Pick<NewMember, "id" | "userId" | "boardId" | "role">[]
) {
  return (
    connection
      .select({
        id: sql<Member["id"]>`json_extract(value, '$.id')`.as("id"),
        userId: sql<User["id"]>`json_extract(value, '$.userId')`.as("user_id"),
        boardId: sql<Board["id"]>`json_extract(value, '$.boardId')`.as(
          "board_id"
        ),
        role: sql<Role>`json_extract(value, '$.role')`.as("role"),
        createdAt: sql<Date>`${memberTable.createdAt.default}`.as("created_at"),
        updatedAt: sql<Date>`${memberTable.updatedAt.default}`.as("updated_at"),
      })
      // One JSON parameter avoids SQLite's per-statement bind limit.
      .from(sql`json_each(${JSON.stringify(members)})`)
      // SQLite requires WHERE to separate SELECT from the upsert clause.
      .where(sql`true`)
  );
}

export const bulkAddMembers = async (
  members: NewMember[],
  trx?: Transaction
) => {
  if (members.length === 0) return [];

  return await (trx ?? db)
    .insert(memberTable)
    .values(members)
    .onConflictDoNothing()
    .returning({
      id: memberTable.id,
      userId: memberTable.userId,
      role: memberTable.role,
    });
};

const prepareCheckIfMemberExists = db
  .select({ id: memberTable.id })
  .from(memberTable)
  .where(
    and(
      eq(memberTable.userId, sql.placeholder("userId")),
      eq(memberTable.boardId, sql.placeholder("boardId"))
    )
  )
  .limit(1)
  .prepare();

export const checkIfMemberExists = async (
  userId: User["id"],
  boardId: Board["id"]
): Promise<boolean> => {
  const existing = await withDbRetry(() =>
    prepareCheckIfMemberExists.execute({
      userId,
      boardId,
    })
  );

  return existing.length > 0;
};

/**
 * Get the number of boards a user is a member of
 * Useful for enforcing one-board limit for guest users
 */
export const getBoardCountForUser = async (
  userId: User["id"]
): Promise<number> => {
  const result = await db
    .select({ value: count() })
    .from(memberTable)
    .where(eq(memberTable.userId, userId));

  return result[0]?.value || 0;
};
