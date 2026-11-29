import { teamMemberTable, teamTable, userTable } from "@/db/schema";
import { TEAM_ROLES } from "@/lib/constants/team";
import type { NewUser, User } from "@/lib/types/user";
import {
  and,
  eq,
  exists,
  inArray,
  isNotNull,
  isNull,
  ne,
  notExists,
  or,
  sql,
} from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";
import { db } from "./client";
import { effectiveBoardAccessQuery } from "./member";

const viewer = alias(userTable, "profile_viewer");
const viewerTeamMember = alias(teamMemberTable, "profile_viewer_team_member");
const targetAccess = effectiveBoardAccessQuery(sql.placeholder("userId")).as(
  "profile_target_access"
);
const viewerAccess = effectiveBoardAccessQuery(
  sql`(select ${userTable.id} from ${userTable} where ${userTable.supabase_id} = ${sql.placeholder("supabaseId")})`
).as("profile_viewer_access");
const publicProfileQuery = db
  .select({ name: userTable.name, email: userTable.email })
  .from(userTable)
  .innerJoin(viewer, eq(viewer.supabase_id, sql.placeholder("supabaseId")))
  .where(
    and(
      eq(userTable.id, sql.placeholder("userId")),
      or(
        eq(userTable.id, viewer.id),
        exists(
          db
            .select({ boardId: targetAccess.boardId })
            .from(targetAccess)
            .innerJoin(
              viewerAccess,
              eq(targetAccess.boardId, viewerAccess.boardId)
            )
            .where(
              and(
                eq(targetAccess.userId, userTable.id),
                eq(viewerAccess.userId, viewer.id),
                or(
                  sql`not ${sql.placeholder("sessionIsGuest")}`,
                  isNotNull(
                    sql`${sql.identifier("profile_viewer_access")}.${sql.identifier("direct_id")}`
                  )
                )
              )
            )
        ),
        and(
          sql`not ${sql.placeholder("sessionIsGuest")}`,
          or(isNull(viewer.isGuest), eq(viewer.isGuest, false)),
          or(isNull(userTable.isGuest), eq(userTable.isGuest, false)),
          exists(
            db
              .select({ id: teamMemberTable.id })
              .from(teamMemberTable)
              .innerJoin(teamTable, eq(teamTable.id, teamMemberTable.teamId))
              .innerJoin(
                viewerTeamMember,
                eq(viewerTeamMember.teamId, teamTable.id)
              )
              .where(
                and(
                  eq(teamMemberTable.userId, userTable.id),
                  eq(viewerTeamMember.userId, viewer.id),
                  inArray(teamMemberTable.role, TEAM_ROLES),
                  inArray(viewerTeamMember.role, TEAM_ROLES)
                )
              )
          )
        )
      )
    )
  )
  .limit(1)
  .prepare();

// Email stays server-side and is used only to create the existing avatar URL.
export async function getVisibleUserProfile(
  userId: User["id"],
  supabaseId: User["supabase_id"],
  sessionIsGuest = false
) {
  const [user] = await publicProfileQuery.execute({
    userId,
    supabaseId,
    sessionIsGuest: Number(sessionIsGuest),
  });
  return user;
}

export async function createUser(user: NewUser) {
  await db
    .insert(userTable)
    .values(user)
    .onConflictDoNothing({ target: userTable.supabase_id });
}

/**
 * Delete a user from the local database
 *
 * TODO: Consider adding Supabase Auth user deletion for complete cleanup
 * Currently only deletes from local DB. For full GDPR compliance, should also
 * call supabase.auth.admin.deleteUser(supabaseId) to remove from Supabase Auth.
 * This would replace the Kinde webhook's user.deleted event functionality.
 *
 * @param userID - The local user ID to delete
 */
export const deleteUser = async (userID: User["id"]) => {
  return db.transaction(async (trx) => {
    const otherOwner = alias(teamMemberTable, "remaining_team_owner");
    const [soleOwnership] = await trx
      .select({ teamId: teamMemberTable.teamId })
      .from(teamMemberTable)
      .where(
        and(
          eq(teamMemberTable.userId, userID),
          eq(teamMemberTable.role, "owner"),
          notExists(
            trx
              .select({ id: otherOwner.id })
              .from(otherOwner)
              .innerJoin(userTable, eq(userTable.id, otherOwner.userId))
              .where(
                and(
                  eq(otherOwner.teamId, teamMemberTable.teamId),
                  ne(otherOwner.userId, userID),
                  eq(otherOwner.role, "owner"),
                  or(isNull(userTable.isGuest), eq(userTable.isGuest, false))
                )
              )
          )
        )
      )
      .limit(1);
    if (soleOwnership)
      throw new Error("The team must have at least one owner.");
    const result = await trx
      .delete(userTable)
      .where(eq(userTable.id, userID))
      .returning({ deletedId: userTable.id });
    return result.length > 0 ? result[0] : "No user deleted";
  });
};

export const findUserByEmail = async (email: User["email"]) => {
  const result = await db
    .select({
      id: userTable.id,
      name: userTable.name,
      email: userTable.email,
    })
    .from(userTable)
    .where(eq(userTable.email, email))
    .limit(1);
  return result.length > 0 ? result[0] : undefined;
};

export const getUserByUserID = async (userID: User["id"]) => {
  const result = await db
    .select()
    .from(userTable)
    .where(eq(userTable.id, userID));
  return result.length > 0 ? result[0] : undefined;
};

/**
 * Get user by Supabase ID
 * Used after migration to authenticate users with their Supabase account
 */
export const getUserBySupabaseId = async (supabaseId: string) => {
  const result = await db
    .select()
    .from(userTable)
    .where(eq(userTable.supabase_id, supabaseId))
    .limit(1);
  return result.length > 0 ? result[0] : undefined;
};

/**
 * Update user with Supabase ID
 * Used during migration to link Supabase accounts to existing user records
 */
export const updateUserSupabaseId = async (
  userId: User["id"],
  supabaseId: string
) => {
  await db
    .update(userTable)
    .set({ supabase_id: supabaseId })
    .where(eq(userTable.id, userId));
};

/**
 * Create a guest user with temporary access
 * Used for anonymous users who want to try the app before signing up
 */
export const createGuestUser = async (data: {
  id: User["id"];
  supabase_id: User["supabase_id"];
  name: User["name"];
  guestExpiresAt: User["guestExpiresAt"];
}) => {
  const user = await db
    .insert(userTable)
    .values({
      id: data.id,
      supabase_id: data.supabase_id,
      name: data.name,
      email: `guest_${data.id}@example.com`, // Placeholder email for guest users
      isGuest: true,
      guestExpiresAt: data.guestExpiresAt,
    })
    .returning();

  if (user.length === 0) {
    throw new Error("Failed to create guest user");
  }

  return user[0];
};

/**
 * Convert a guest user to a permanent user
 * Used when a guest user claims their account with an email
 */
export const convertGuestToUser = async (
  supabaseId: User["supabase_id"],
  email: User["email"],
  name: User["name"]
) => {
  await db
    .update(userTable)
    .set({
      isGuest: false,
      guestExpiresAt: null,
      email,
      name,
    })
    .where(eq(userTable.supabase_id, supabaseId));
};
