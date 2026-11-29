import * as schema from "@/db/schema";
import type { User } from "@/lib/types/user";
import { pushSQLiteSchema } from "drizzle-kit/api";
import type { createTestDatabase } from "./database";

type TestDatabase = ReturnType<typeof createTestDatabase>["db"];

export async function seedActionBoards(
  db: TestDatabase,
  otherUserId: User["id"]
) {
  const setup = await pushSQLiteSchema(schema, db);
  await setup.apply();
  await db.$client.execute("PRAGMA foreign_keys = ON");
  await db.insert(schema.userTable).values(
    ["actor", otherUserId].map((id) => ({
      id,
      name: id,
      email: id + "@example.invalid",
      supabase_id: id,
    }))
  );
  await db.insert(schema.boardTable).values([
    { id: "board-a", title: "Board A", state: 0 },
    { id: "board-b", title: "Board B", state: 0 },
  ]);
}

export async function seedInheritedBoardOwner(db: TestDatabase) {
  const setup = await pushSQLiteSchema(schema, db);
  await setup.apply();
  await db.$client.executeMultiple(`
    INSERT INTO user (id, name, email, supabase_id, is_guest) VALUES ('actor', 'Actor', 'actor@example.invalid', 'auth-actor', NULL);
    INSERT INTO team (id, name) VALUES ('team', 'Product');
    INSERT INTO team_member (id, team_id, user_id, role) VALUES ('team-owner', 'team', 'actor', 'owner');
    INSERT INTO board (id, title, state, visibility, team_id) VALUES ('team-board', 'Team', 0, 'team', 'team');
  `);
}
