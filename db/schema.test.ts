import * as schema from "@/db/schema";
import { db } from "@/lib/db/client";
import { checkMemberRole } from "@/lib/db/member";
import type * as TestDatabase from "@/tests/helpers/database";
import { pushSQLiteSchema } from "drizzle-kit/api";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/libsql";

jest.mock("@/lib/db/client", () =>
  jest
    .requireActual<typeof TestDatabase>("@/tests/helpers/database")
    .createTestDatabase()
);

const client = db.$client;
const relationalDb = drizzle(client, { schema });
let sequence = 0;

async function createTeam() {
  const id = `team-${++sequence}`;
  await client.execute({
    sql: "INSERT INTO team (id, name) VALUES (?, 'Retrospective team')",
    args: [id],
  });
  return id;
}

beforeAll(async () => {
  // Apply the actual schema only to this temporary database; no migration files.
  const setup = await pushSQLiteSchema(schema, db);
  await setup.apply();
  await client.execute("PRAGMA foreign_keys = ON");
  await db.insert(schema.userTable).values({
    id: "team-user",
    name: "Team user",
    email: "team@example.invalid",
    supabase_id: "team-user",
  });
});

it("stores a team and defaults a new membership to member", async () => {
  const teamId = await createTeam();
  await client.execute({
    sql: "INSERT INTO team_member (id, team_id, user_id) VALUES (?, ?, 'team-user')",
    args: [teamId, teamId],
  });
  const { rows } = await client.execute({
    sql: "SELECT role, created_at FROM team_member WHERE team_id = ?",
    args: [teamId],
  });
  expect(rows).toEqual([
    expect.objectContaining({ role: "member", created_at: expect.any(Number) }),
  ]);
  const team = await client.execute({
    sql: "SELECT name, created_at, updated_at FROM team WHERE id = ?",
    args: [teamId],
  });
  expect(team.rows).toEqual([
    {
      name: "Retrospective team",
      created_at: expect.any(Number),
      updated_at: expect.any(Number),
    },
  ]);
});

it("rejects duplicate memberships and unsupported team roles", async () => {
  const teamId = await createTeam();
  await client.execute({
    sql: "INSERT INTO team_member (id, team_id, user_id, role) VALUES (?, ?, 'team-user', 'owner')",
    args: [teamId, teamId],
  });
  await expect(
    client.execute({
      sql: "INSERT INTO team_member (id, team_id, user_id) VALUES (?, ?, 'team-user')",
      args: [`${teamId}-duplicate`, teamId],
    })
  ).rejects.toThrow(/UNIQUE/);
  await expect(
    client.execute({
      sql: "UPDATE team_member SET role = 'guest' WHERE team_id = ?",
      args: [teamId],
    })
  ).rejects.toThrow(/CHECK/);
});

it("rejects memberships with missing teams or users", async () => {
  const teamId = await createTeam();
  for (const [team, user] of [
    ["missing-team", "team-user"],
    [teamId, "missing-user"],
  ]) {
    await expect(
      client.execute({
        sql: "INSERT INTO team_member (id, team_id, user_id) VALUES (?, ?, ?)",
        args: [`${team}-${user}`, team, user],
      })
    ).rejects.toThrow(/FOREIGN KEY/);
  }
});

it("stores multiple email-free reusable links with nullable expiry and unique hashes", async () => {
  const teamId = await createTeam();
  const otherTeamId = await createTeam();
  const insert = (id: string, tokenHash: string, team = teamId) =>
    client.execute({
      sql: "INSERT INTO team_invitation (id, team_id, token_hash) VALUES (?, ?, ?)",
      args: [id, team, tokenHash],
    });
  await insert(teamId, "a".repeat(64));
  await insert(`${teamId}-second`, "b".repeat(64));
  const { rows } = await client.execute({
    sql: "SELECT expires_at FROM team_invitation WHERE team_id = ?",
    args: [teamId],
  });
  expect(rows).toEqual([{ expires_at: null }, { expires_at: null }]);
  await expect(
    insert(`${teamId}-duplicate`, "a".repeat(64), otherTeamId)
  ).rejects.toThrow(/UNIQUE/);
  const plan = await client.execute({
    sql: "EXPLAIN QUERY PLAN SELECT id FROM team_invitation WHERE team_id = ?",
    args: [teamId],
  });
  expect(plan.rows).toEqual([
    expect.objectContaining({
      detail: expect.stringContaining(
        "USING INDEX team_invitations_team_id_index"
      ),
    }),
  ]);
});

it("rejects team links with missing teams or creators", async () => {
  const teamId = await createTeam();
  await expect(
    client.execute({
      sql: "INSERT INTO team_invitation (id, team_id, token_hash) VALUES (?, 'missing-team', ?)",
      args: [`${teamId}-missing-team`, "missing-team-hash"],
    })
  ).rejects.toThrow(/FOREIGN KEY/);
  await expect(
    client.execute({
      sql: "INSERT INTO team_invitation (id, team_id, token_hash, invited_by) VALUES (?, ?, ?, 'missing-user')",
      args: [`${teamId}-missing-user`, teamId, "missing-user-hash"],
    })
  ).rejects.toThrow(/FOREIGN KEY/);
});

it("requires consistent Private and Team assignments", async () => {
  await db
    .insert(schema.boardTable)
    .values({ id: "schema-private", title: "Private", state: 0 });
  await expect(
    client.execute(
      "INSERT INTO board (id, title, state, visibility) VALUES ('schema-team-label', 'Team label', 0, 'team')"
    )
  ).rejects.toThrow(/CHECK/);
  const { rows } = await client.execute(
    "SELECT id, visibility, team_id FROM board WHERE id IN ('schema-private', 'schema-team-label') ORDER BY id"
  );
  expect(rows).toEqual([
    { id: "schema-private", visibility: "private", team_id: null },
  ]);
});

it("blocks deleting a team with boards and cascades memberships and invitations after its boards are removed", async () => {
  const teamId = await createTeam();
  await client.execute({
    sql: "INSERT INTO board (id, title, state, visibility, team_id, user_id) VALUES (?, 'Team board', 0, 'team', ?, 'team-user')",
    args: [teamId, teamId],
  });
  await client.execute({
    sql: "INSERT INTO team_member (id, team_id, user_id) VALUES (?, ?, 'team-user')",
    args: [teamId, teamId],
  });
  await client.execute({
    sql: "INSERT INTO team_invitation (id, team_id, token_hash, expires_at) VALUES (?, ?, ?, 2000000000)",
    args: [teamId, teamId, "e".repeat(64)],
  });
  await expect(
    client.execute({ sql: "DELETE FROM team WHERE id = ?", args: [teamId] })
  ).rejects.toThrow(/FOREIGN KEY/);
  expect(
    (
      await client.execute({
        sql: "SELECT id FROM board WHERE id = ?",
        args: [teamId],
      })
    ).rows
  ).toEqual([{ id: teamId }]);
  expect(
    await relationalDb.query.boardTable.findFirst({
      where: eq(schema.boardTable.id, teamId),
      with: { team: true, creator: true },
    })
  ).toMatchObject({ team: { id: teamId }, creator: { id: "team-user" } });
  await client.execute({
    sql: "DELETE FROM board WHERE id = ?",
    args: [teamId],
  });
  await client.execute({
    sql: "DELETE FROM team WHERE id = ?",
    args: [teamId],
  });
  expect(
    (
      await client.execute({
        sql: "SELECT id FROM team_member WHERE team_id = ?",
        args: [teamId],
      })
    ).rows
  ).toEqual([]);
  expect(
    (
      await client.execute({
        sql: "SELECT id FROM team_invitation WHERE team_id = ?",
        args: [teamId],
      })
    ).rows
  ).toEqual([]);
});

it("loads team relations and retains invitations after deleting their inviter", async () => {
  const teamId = await createTeam();
  await db.insert(schema.userTable).values({
    id: "departing-user",
    name: "Departing user",
    email: "departing@example.invalid",
    supabase_id: "departing-user",
  });
  await db.insert(schema.teamMemberTable).values({
    id: teamId,
    teamId,
    userId: "departing-user",
    role: "owner",
  });
  await db.insert(schema.teamInvitationTable).values({
    id: teamId,
    teamId,
    tokenHash: "f".repeat(64),
    invitedBy: "departing-user",
    expiresAt: new Date("2030-01-01T00:00:00Z"),
  });
  const readTeam = () =>
    relationalDb.query.teamTable.findFirst({
      where: eq(schema.teamTable.id, teamId),
      with: {
        members: { with: { user: true } },
        invitations: { with: { inviter: true } },
      },
    });
  expect(await readTeam()).toMatchObject({
    members: [{ user: { id: "departing-user" } }],
    invitations: [{ inviter: { id: "departing-user" } }],
  });
  expect(
    await relationalDb.query.userTable.findFirst({
      where: eq(schema.userTable.id, "departing-user"),
      with: {
        teamMemberships: { with: { team: true } },
        teamInvitations: { with: { team: true } },
      },
    })
  ).toMatchObject({
    teamMemberships: [{ team: { id: teamId } }],
    teamInvitations: [{ team: { id: teamId } }],
  });
  await db
    .delete(schema.userTable)
    .where(eq(schema.userTable.id, "departing-user"));
  expect(await readTeam()).toMatchObject({
    members: [],
    invitations: [{ id: teamId, invitedBy: null, inviter: null }],
  });
});

it("grants inherited team ownership but does not grant access to Private boards", async () => {
  const teamId = await createTeam();
  await db.insert(schema.teamMemberTable).values({
    id: teamId,
    teamId,
    userId: "team-user",
    role: "owner",
  });
  await db.insert(schema.boardTable).values({
    id: teamId,
    teamId,
    title: "Team board",
    state: 0,
    visibility: "team",
  });
  await expect(checkMemberRole("team-user", teamId)).resolves.toBe(0);
  await db.insert(schema.boardTable).values({
    id: teamId + "-private",
    title: "Private board",
    state: 0,
    visibility: "private",
  });
  await expect(
    checkMemberRole("team-user", teamId + "-private")
  ).resolves.toBeNull();
  await db.insert(schema.memberTable).values({
    id: teamId,
    boardId: teamId,
    userId: "team-user",
    role: 2,
  });
  await expect(checkMemberRole("team-user", teamId)).resolves.toBe(0);
});
