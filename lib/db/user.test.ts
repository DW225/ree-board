import * as schema from "@/db/schema";
import { pushSQLiteSchema } from "drizzle-kit/api";
import type * as TestDatabase from "@/tests/helpers/database";
import { db } from "./client";
import { deleteUser } from "./user";

jest.mock("@/lib/db/client", () =>
  jest
    .requireActual<typeof TestDatabase>("@/tests/helpers/database")
    .createTestDatabase()
);
const client = db.$client;
beforeAll(async () => {
  const setup = await pushSQLiteSchema(schema, db);
  await setup.apply();
  await client.execute("PRAGMA foreign_keys = ON");
});
beforeEach(async () => {
  await client.executeMultiple(`
    DELETE FROM team_member; DELETE FROM team; DELETE FROM user;
    INSERT INTO user(id,name,email,supabase_id) VALUES ('alpha','alpha','alpha@example.com','alpha'), ('beta','beta','beta@example.com','beta');
    INSERT INTO team(id,name) VALUES ('team','Team');
    INSERT INTO team_member(id,team_id,user_id,role) VALUES ('alpha-team','team','alpha','owner'), ('beta-team','team','beta','member');
  `);
});

it("rejects deletion of a sole team owner before any cascade", async () => {
  const before = (await client.execute("SELECT * FROM team_member ORDER BY id"))
    .rows;
  await expect(deleteUser("alpha")).rejects.toThrow("at least one owner");
  expect(
    (await client.execute("SELECT * FROM user WHERE id = 'alpha'")).rows
  ).toHaveLength(1);
  expect(
    (await client.execute("SELECT * FROM team_member ORDER BY id")).rows
  ).toEqual(before);
});

it("deletes a Member and keeps the existing absent-user result", async () => {
  expect(await deleteUser("beta")).toEqual({ deletedId: "beta" });
  expect(
    (await client.execute("SELECT * FROM team_member WHERE user_id = 'beta'"))
      .rows
  ).toHaveLength(0);
  expect(await deleteUser("missing")).toBe("No user deleted");
});

it("keeps one Owner when two owner account deletions run at the same time", async () => {
  await client.execute(
    "UPDATE team_member SET role = 'owner' WHERE user_id = 'beta'"
  );
  const results = await Promise.allSettled([
    deleteUser("alpha"),
    deleteUser("beta"),
  ]);
  expect(results.filter(({ status }) => status === "fulfilled")).toHaveLength(
    1
  );
  expect(
    (await client.execute("SELECT * FROM team_member WHERE role = 'owner'"))
      .rows
  ).toHaveLength(1);
  expect((await client.execute("SELECT * FROM user")).rows).toHaveLength(1);
});

it("checks every team before deleting an owner", async () => {
  await client.executeMultiple(`
    UPDATE team_member SET role = 'owner' WHERE user_id = 'beta';
    INSERT INTO team(id,name) VALUES ('other','Other');
    INSERT INTO team_member(id,team_id,user_id,role) VALUES ('alpha-other','other','alpha','owner');
  `);
  await expect(deleteUser("alpha")).rejects.toThrow("at least one owner");
  expect(
    (await client.execute("SELECT * FROM team_member WHERE user_id = 'alpha'"))
      .rows
  ).toHaveLength(2);
  expect(
    (await client.execute("SELECT * FROM user WHERE id = 'alpha'")).rows
  ).toHaveLength(1);
});

it("does not count a guest account as a remaining team owner", async () => {
  await client.executeMultiple(
    "UPDATE team_member SET role = 'owner' WHERE user_id = 'beta'; UPDATE user SET is_guest = 1 WHERE id = 'beta';"
  );
  await expect(deleteUser("alpha")).rejects.toThrow("at least one owner");
  expect(
    (await client.execute("SELECT * FROM user WHERE id = 'alpha'")).rows
  ).toHaveLength(1);
});
