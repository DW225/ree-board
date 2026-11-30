import { TeamOperationError } from "./teamError";
import { teamMemberTable, teamTable, userTable } from "@/db/schema";
import { TEAM_ROLES, TEAM_USER_SEARCH_LIMIT } from "@/lib/constants/team";
import type { Transaction } from "@/lib/types/db";
import type {
  Team,
  TeamMemberView,
  TeamRole,
  TeamWithRole,
  TeamUserMatch,
  TeamUserResolution,
  TeamMembersAdded,
} from "@/lib/types/team";
import type { User } from "@/lib/types/user";
import { and, eq, inArray, isNull, ne, or, sql } from "drizzle-orm";
import type { SQLWrapper } from "drizzle-orm";
import { nanoid } from "nanoid";
import { db } from "./client";

const registeredAccount = or(
  isNull(userTable.isGuest),
  eq(userTable.isGuest, false)
);

const teamsQuery = db
  .select({
    id: teamTable.id,
    name: teamTable.name,
    createdAt: teamTable.createdAt,
    updatedAt: teamTable.updatedAt,
    role: teamMemberTable.role,
  })
  .from(teamTable)
  .innerJoin(teamMemberTable, eq(teamMemberTable.teamId, teamTable.id))
  .innerJoin(userTable, eq(userTable.id, teamMemberTable.userId))
  .where(
    and(
      eq(teamMemberTable.userId, sql.placeholder("userId")),
      registeredAccount,
      inArray(teamMemberTable.role, TEAM_ROLES)
    )
  )
  .prepare();

export function fetchTeams(userId: User["id"]): Promise<TeamWithRole[]> {
  return teamsQuery.execute({ userId });
}

function teamRoleQuery(
  connection: typeof db | Transaction,
  userId: User["id"] | SQLWrapper,
  teamId: Team["id"] | SQLWrapper
) {
  return connection
    .select({ role: teamMemberTable.role })
    .from(teamMemberTable)
    .innerJoin(userTable, eq(userTable.id, teamMemberTable.userId))
    .where(
      and(
        eq(teamMemberTable.userId, userId),
        eq(teamMemberTable.teamId, teamId),
        registeredAccount,
        inArray(teamMemberTable.role, TEAM_ROLES)
      )
    )
    .limit(1);
}
const roleQuery = teamRoleQuery(
  db,
  sql.placeholder("userId"),
  sql.placeholder("teamId")
).prepare();

export async function getTeamRole(
  userId: User["id"],
  teamId: Team["id"],
  trx?: Transaction
): Promise<TeamRole | null> {
  const [member] = trx
    ? await teamRoleQuery(trx, userId, teamId)
    : await roleQuery.execute({ userId, teamId });
  return member?.role ?? null;
}

const membersQuery = db
  .select({
    id: teamMemberTable.id,
    userId: teamMemberTable.userId,
    username: userTable.name,
    role: teamMemberTable.role,
  })
  .from(teamMemberTable)
  .innerJoin(userTable, eq(userTable.id, teamMemberTable.userId))
  .where(
    and(
      eq(teamMemberTable.teamId, sql.placeholder("teamId")),
      registeredAccount,
      inArray(teamMemberTable.role, TEAM_ROLES)
    )
  )
  .prepare();

export function fetchTeamMembers(
  teamId: Team["id"]
): Promise<TeamMemberView[]> {
  return membersQuery.execute({ teamId });
}

export async function requireRegisteredTeamUser(
  userId: User["id"],
  trx: Transaction,
  sessionIsGuest: boolean
): Promise<void> {
  const [user] = await trx
    .select({ id: userTable.id })
    .from(userTable)
    .where(and(eq(userTable.id, userId), registeredAccount))
    .limit(1);
  if (sessionIsGuest || !user)
    throw new TeamOperationError("registered_required");
}

export async function requireTeamOwner(
  actorId: User["id"],
  teamId: Team["id"],
  trx: Transaction,
  sessionIsGuest: boolean
): Promise<void> {
  await requireRegisteredTeamUser(actorId, trx, sessionIsGuest);
  if ((await getTeamRole(actorId, teamId, trx)) !== "owner")
    throw new TeamOperationError("owner_required");
}

async function assertTeamOwnerRemains(
  teamId: Team["id"],
  departingUserId: User["id"],
  trx: Transaction
): Promise<void> {
  const [owner] = await trx
    .select({ id: teamMemberTable.id })
    .from(teamMemberTable)
    .innerJoin(userTable, eq(userTable.id, teamMemberTable.userId))
    .where(
      and(
        eq(teamMemberTable.teamId, teamId),
        eq(teamMemberTable.role, "owner"),
        ne(teamMemberTable.userId, departingUserId),
        registeredAccount
      )
    )
    .limit(1);
  if (!owner) throw new TeamOperationError("last_owner");
}

export function createTeam(
  name: Team["name"],
  actorId: User["id"],
  sessionIsGuest: boolean
): Promise<Pick<Team, "id">> {
  return db.transaction(async (trx) => {
    await requireRegisteredTeamUser(actorId, trx, sessionIsGuest);
    const id = nanoid();
    await trx.insert(teamTable).values({ id, name });
    await trx
      .insert(teamMemberTable)
      .values({ id: nanoid(), teamId: id, userId: actorId, role: "owner" });
    return { id };
  });
}

export async function renameTeam(
  teamId: Team["id"],
  name: Team["name"],
  actorId: User["id"],
  sessionIsGuest: boolean
): Promise<void> {
  await db.transaction(async (trx) => {
    await requireTeamOwner(actorId, teamId, trx, sessionIsGuest);
    await trx
      .update(teamTable)
      .set({ name, updatedAt: new Date() })
      .where(eq(teamTable.id, teamId));
  });
}

export function findTeamUser(
  teamId: Team["id"],
  email: User["email"],
  actorId: User["id"],
  sessionIsGuest: boolean
): Promise<Pick<User, "id" | "name"> | null> {
  return db.transaction(async (trx) => {
    await requireTeamOwner(actorId, teamId, trx, sessionIsGuest);
    const [user] = await trx
      .select({ id: userTable.id, name: userTable.name })
      .from(userTable)
      .where(and(eq(userTable.email, email), registeredAccount))
      .limit(1);
    return user ?? null;
  });
}

export async function addTeamMember(
  teamId: Team["id"],
  userId: User["id"],
  actorId: User["id"],
  sessionIsGuest: boolean
): Promise<void> {
  await db.transaction(async (trx) => {
    await requireTeamOwner(actorId, teamId, trx, sessionIsGuest);
    await requireRegisteredTeamUser(userId, trx, false);
    if (await getTeamRole(userId, teamId, trx))
      throw new TeamOperationError("already_member");
    await trx
      .insert(teamMemberTable)
      .values({ id: nanoid(), teamId, userId, role: "member" });
  });
}

// Match SQLite's ASCII case folding without changing accented letters.
function normalizeUserIdentifier(value: string): string {
  return value.replace(/[A-Z]/g, (letter) => letter.toLowerCase());
}

export function searchTeamUsers(
  teamId: Team["id"],
  query: string,
  actorId: User["id"],
  sessionIsGuest: boolean
): Promise<TeamUserMatch[]> {
  return db.transaction(async (trx) => {
    await requireTeamOwner(actorId, teamId, trx, sessionIsGuest);
    const normalized = normalizeUserIdentifier(query);
    const escaped = Array.from(normalized, (character) =>
      /[%_\\]/.test(character) ? `\\${character}` : character
    );
    const contains = `%${escaped.join("")}%`;
    const fuzzy = `%${escaped.join("%")}%`;
    return trx
      .select({
        id: userTable.id,
        name: userTable.name,
        alreadyMember: sql<boolean>`${teamMemberTable.id} is not null`.mapWith(
          Boolean
        ),
      })
      .from(userTable)
      .leftJoin(
        teamMemberTable,
        and(
          eq(teamMemberTable.userId, userTable.id),
          eq(teamMemberTable.teamId, teamId)
        )
      )
      .where(
        and(
          registeredAccount,
          normalized.includes("@")
            ? eq(userTable.email, query.toLowerCase())
            : sql`lower(${userTable.name}) like ${fuzzy} escape ${"\\"}`
        )
      )
      .orderBy(
        sql`case when lower(${userTable.name}) = ${normalized} then 0
        when lower(${userTable.name}) like ${`${escaped.join("")}%`} escape ${"\\"} then 1
        when lower(${userTable.name}) like ${contains} escape ${"\\"} then 2 else 3 end`,
        userTable.name,
        userTable.id
      )
      .limit(TEAM_USER_SEARCH_LIMIT)
      .prepare()
      .execute();
  });
}

export function resolveTeamUsers(
  teamId: Team["id"],
  identifiers: string[],
  actorId: User["id"],
  sessionIsGuest: boolean
): Promise<TeamUserResolution[]> {
  return db.transaction(async (trx) => {
    await requireTeamOwner(actorId, teamId, trx, sessionIsGuest);
    const normalized = identifiers.map(normalizeUserIdentifier);
    const emails = identifiers
      .filter((value) => value.includes("@"))
      .map((value) => value.toLowerCase());
    const names = normalized.filter((value) => !value.includes("@"));
    const users = await trx
      .select({
        id: userTable.id,
        name: userTable.name,
        email: userTable.email,
        alreadyMember: sql<boolean>`${teamMemberTable.id} is not null`.mapWith(
          Boolean
        ),
      })
      .from(userTable)
      .leftJoin(
        teamMemberTable,
        and(
          eq(teamMemberTable.userId, userTable.id),
          eq(teamMemberTable.teamId, teamId)
        )
      )
      .where(
        and(
          registeredAccount,
          or(
            // shortcut: name matching scans accounts; add a lower(name) index when account volume grows.
            names.length
              ? inArray(sql`lower(${userTable.name})`, names)
              : undefined,
            emails.length ? inArray(userTable.email, emails) : undefined
          )
        )
      );
    return identifiers.map((identifier) => {
      const matches = users.filter((user) =>
        identifier.includes("@")
          ? user.email.toLowerCase() === identifier.toLowerCase()
          : normalizeUserIdentifier(user.name) ===
            normalizeUserIdentifier(identifier)
      );
      const match = matches.length === 1 ? matches[0] : null;
      return {
        identifier,
        user: match
          ? {
              id: match.id,
              name: match.name,
              alreadyMember: match.alreadyMember,
            }
          : null,
        ambiguous: matches.length > 1,
      };
    });
  });
}

export function addTeamMembers(
  teamId: Team["id"],
  userIds: User["id"][],
  actorId: User["id"],
  sessionIsGuest: boolean
): Promise<TeamMembersAdded> {
  return db.transaction(async (trx) => {
    await requireTeamOwner(actorId, teamId, trx, sessionIsGuest);
    const users = await trx
      .select({ id: userTable.id })
      .from(userTable)
      .where(and(inArray(userTable.id, userIds), registeredAccount));
    if (users.length !== userIds.length)
      throw new TeamOperationError("registered_required");
    const added = await trx
      .insert(teamMemberTable)
      .values(
        userIds.map((userId) => ({
          id: nanoid(),
          teamId,
          userId,
          role: "member" as const,
        }))
      )
      .onConflictDoNothing({
        target: [teamMemberTable.teamId, teamMemberTable.userId],
      })
      .returning({ id: teamMemberTable.id });
    return {
      added: added.length,
      alreadyMembers: userIds.length - added.length,
    };
  });
}

async function changeTeamMember(
  teamId: Team["id"],
  userId: User["id"],
  role: TeamRole | null,
  actorId: User["id"],
  sessionIsGuest: boolean,
  leaving = false
): Promise<void> {
  await db.transaction(async (trx) => {
    if (leaving) await requireRegisteredTeamUser(actorId, trx, sessionIsGuest);
    else await requireTeamOwner(actorId, teamId, trx, sessionIsGuest);
    const [member] = await trx
      .select({ role: teamMemberTable.role })
      .from(teamMemberTable)
      .where(
        and(
          eq(teamMemberTable.teamId, teamId),
          eq(teamMemberTable.userId, userId)
        )
      )
      .limit(1);
    if (!member) throw new TeamOperationError("member_not_found");
    if (role) await requireRegisteredTeamUser(userId, trx, false);
    if (member.role === "owner" && role !== "owner")
      await assertTeamOwnerRemains(teamId, userId, trx);
    const target = and(
      eq(teamMemberTable.teamId, teamId),
      eq(teamMemberTable.userId, userId)
    );
    if (role) await trx.update(teamMemberTable).set({ role }).where(target);
    else await trx.delete(teamMemberTable).where(target);
  });
}

export async function updateTeamMemberRole(
  teamId: Team["id"],
  userId: User["id"],
  role: TeamRole,
  actorId: User["id"],
  sessionIsGuest: boolean
): Promise<void> {
  return changeTeamMember(teamId, userId, role, actorId, sessionIsGuest);
}

export async function removeTeamMember(
  teamId: Team["id"],
  userId: User["id"],
  actorId: User["id"],
  sessionIsGuest: boolean
): Promise<void> {
  return changeTeamMember(teamId, userId, null, actorId, sessionIsGuest);
}

export async function leaveTeam(
  teamId: Team["id"],
  actorId: User["id"],
  sessionIsGuest: boolean
): Promise<void> {
  return changeTeamMember(teamId, actorId, null, actorId, sessionIsGuest, true);
}
