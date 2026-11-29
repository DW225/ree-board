import { boardTable, memberTable, userTable } from "@/db/schema";
import { Role } from "@/lib/constants/role";
import type { Board, BoardWithRole, NewBoard } from "@/lib/types/board";
import type { User } from "@/lib/types/user";
import { and, eq, getTableColumns, isNotNull, ne, or, sql } from "drizzle-orm";
import { nanoid } from "nanoid";
import invariant from "tiny-invariant";
import { db, withDbRetry } from "./client";
import {
  checkMemberRole,
  effectiveBoardAccessQuery,
  fetchEffectiveBoardMembers,
  newMemberRows,
} from "./member";
import { requireRegisteredTeamUser, requireTeamOwner } from "./team";

const effectiveBoardAccess = effectiveBoardAccessQuery(
  sql.placeholder("userId")
).as("effective_board_access");

const prepareFetchBoardsByUserId = db
  .select({
    ...getTableColumns(boardTable),
    role: sql<Role>`case when ${sql.placeholder("sessionIsGuest")} then ${Role.guest} else ${effectiveBoardAccess.role} end`,
  })
  .from(boardTable)
  .innerJoin(
    effectiveBoardAccess,
    eq(boardTable.id, effectiveBoardAccess.boardId)
  )
  .where(
    and(
      eq(effectiveBoardAccess.userId, sql.placeholder("userId")),
      or(
        sql`not ${sql.placeholder("sessionIsGuest")}`,
        isNotNull(effectiveBoardAccess.directId)
      )
    )
  )
  .prepare();

export async function fetchBoards(
  userId: User["id"],
  sessionIsGuest = false
): Promise<BoardWithRole[]> {
  invariant(userId, "User ID is required");
  return withDbRetry(() =>
    prepareFetchBoardsByUserId.execute({
      userId,
      sessionIsGuest: Number(sessionIsGuest),
    })
  );
}

export async function createBoard(
  newBoard: NewBoard,
  userID: User["id"],
  sessionIsGuest = false,
  recipientEmails: User["email"][] = []
) {
  return await db.transaction(async (tx) => {
    await requireRegisteredTeamUser(userID, tx, sessionIsGuest);
    if (newBoard.visibility === "team") {
      if (!newBoard.teamId) throw new Error("Team boards require a team.");
      await requireTeamOwner(userID, newBoard.teamId, tx, sessionIsGuest);
    }
    const [board] = await tx
      .insert(boardTable)
      .values({
        id: newBoard.id,
        title: newBoard.title,
        visibility: newBoard.visibility,
        teamId: newBoard.teamId,
        state: newBoard.state,
        creator: userID,
      })
      .returning({ id: boardTable.id });

    if (!board) {
      throw new Error("Failed to create board");
    }

    if (newBoard.visibility !== "team") {
      await tx.insert(memberTable).values({
        id: nanoid(),
        userId: userID,
        boardId: board.id,
        role: Role.owner,
      });
    }

    if (recipientEmails.length > 0) {
      const recipients = await tx
        .select({ id: userTable.id })
        .from(userTable)
        .where(
          and(
            ne(userTable.id, userID),
            sql`${userTable.email} IN (SELECT value FROM json_each(${JSON.stringify(recipientEmails)}))`
          )
        )
        .orderBy(userTable.id);
      await tx.insert(memberTable).select(
        newMemberRows(
          tx,
          recipients.map((recipient) => ({
            id: nanoid(),
            userId: recipient.id,
            boardId: board.id,
            role: Role.member,
          }))
        )
      );
    }

    return board.id;
  });
}

export function deleteBoard(
  boardId: Board["id"],
  userId: User["id"],
  sessionIsGuest = false
) {
  return db.transaction(async (trx) => {
    const role = await checkMemberRole(userId, boardId, trx, sessionIsGuest);

    if (role !== Role.owner) {
      throw new Error("Insufficient permissions to delete board");
    }

    try {
      await trx.delete(boardTable).where(eq(boardTable.id, boardId)).execute();
    } catch (error) {
      console.error("Failed to delete board from database:", error);
      throw new Error("Failed to delete board");
    }

    // Return void - server actions don't need to return the DB result object
  });
}

export function updateBoard(
  boardId: Board["id"],
  updates: Partial<
    Pick<Board, "title" | "state" | "description" | "visibility" | "teamId">
  >,
  userId: User["id"],
  sessionIsGuest = false
) {
  return db.transaction(async (trx) => {
    const role = await checkMemberRole(userId, boardId, trx, sessionIsGuest);

    if (role !== Role.owner) {
      throw new Error("Insufficient permissions to update board");
    }

    const [current] = await trx
      .select()
      .from(boardTable)
      .where(eq(boardTable.id, boardId))
      .limit(1);
    if (!current) throw new Error("Board not found");
    const moving =
      updates.visibility !== undefined &&
      (updates.visibility !== current.visibility ||
        updates.teamId !== current.teamId);
    if (moving && updates.visibility === "team") {
      if (!updates.teamId) throw new Error("Team boards require a team.");
      await requireTeamOwner(userId, updates.teamId, trx, sessionIsGuest);
    }
    if (moving && updates.visibility === "private") {
      await trx
        .insert(memberTable)
        .values({ id: nanoid(), userId, boardId, role: Role.owner })
        .onConflictDoUpdate({
          target: [memberTable.boardId, memberTable.userId],
          set: { role: Role.owner, updatedAt: new Date() },
          setWhere: ne(memberTable.role, Role.owner),
        });
    }
    if ((updates.visibility ?? current.visibility) === "private") {
      const members = await fetchEffectiveBoardMembers(boardId, trx);
      const hasDirectOwner = members.some(
        (member) =>
          member.id !== null &&
          member.directRole === Role.owner &&
          member.role === Role.owner
      );
      if (!hasDirectOwner) {
        throw new Error("Private boards require a valid direct owner.");
      }
    }

    try {
      const [board] = await trx
        .update(boardTable)
        .set({
          ...updates,
          updatedAt: new Date(),
        })
        .where(eq(boardTable.id, boardId))
        .returning();
      if (!board) throw new Error("Board not found");
      return board;
    } catch (error) {
      console.error("Failed to update board in database:", error);
      throw new Error("Failed to update board");
    }
  });
}

const prepareFetchBoardsWhereUserIsAdmin = db
  .select(getTableColumns(boardTable))
  .from(boardTable)
  .innerJoin(
    effectiveBoardAccess,
    eq(boardTable.id, effectiveBoardAccess.boardId)
  )
  .where(
    and(
      eq(effectiveBoardAccess.userId, sql.placeholder("userId")),
      eq(effectiveBoardAccess.role, Role.owner),
      sql`not ${sql.placeholder("sessionIsGuest")}`
    )
  )
  .prepare();

export async function fetchBoardsWhereUserIsAdmin(
  userId: User["id"],
  sessionIsGuest = false
): Promise<Board[]> {
  invariant(userId, "User ID is required");
  return withDbRetry(() =>
    prepareFetchBoardsWhereUserIsAdmin.execute({
      userId,
      sessionIsGuest: Number(sessionIsGuest),
    })
  );
}
