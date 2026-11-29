import * as schema from "@/db/schema";
import { pushSQLiteSchema } from "drizzle-kit/api";
import type * as TestDatabase from "@/tests/helpers/database";
import { getVisibleUserProfile } from "@/lib/db/user";
/// <reference types="jest" />
import { GET } from "./route";
import { db } from "@/lib/db/client";
import { createClient } from "@/lib/utils/supabase/server";
import { NextRequest } from "next/server";
import { explainQuery } from "@/tests/helpers/query-plan";

jest.mock("@/lib/utils/supabase/server", () => ({ createClient: jest.fn() }));
jest.mock("@/lib/db/client", () =>
  jest
    .requireActual<typeof TestDatabase>("@/tests/helpers/database")
    .createTestDatabase()
);

const client = db.$client;
const mockGetUser = jest.fn();
const request = (id: string) =>
  GET(new NextRequest(`https://board.example/api/user/${id}`), {
    params: Promise.resolve({ id }),
  });

it("scopes both profile grant projections to indexed target and viewer lookups", async () => {
  const plan = await explainQuery(client, () => request("peer"));
  expect(plan).not.toEqual(
    expect.arrayContaining([
      expect.stringMatching(/\bSCAN (?:member|team_member|board)(?: USING|$)/),
    ])
  );
  expect(
    plan.filter((detail) =>
      /SEARCH member USING (?:COVERING )?INDEX .*\(user_id=\?\)/.test(detail)
    ).length
  ).toBeGreaterThanOrEqual(2);
  expect(
    plan.filter((detail) =>
      /SEARCH team_member USING (?:COVERING )?INDEX .*\(user_id=\?\)/.test(
        detail
      )
    ).length
  ).toBeGreaterThanOrEqual(2);
});

beforeAll(async () => {
  const setup = await pushSQLiteSchema(schema, db);
  await setup.apply();
  await client.execute("PRAGMA foreign_keys = ON");
  await client.executeMultiple(`
    INSERT INTO board (id, title, state) VALUES ('board-a', 'Shared', 0), ('board-b', 'Other', 0);
    INSERT INTO user(id, name, email, supabase_id) VALUES
      ('actor', 'Actor', 'actor@example.com', 'auth-actor'),
      ('peer', 'Peer', 'peer@example.com', 'auth-peer'),
      ('outsider', 'Outsider', 'outsider@example.com', 'auth-outsider');
  `);
});

beforeEach(async () => {
  jest
    .mocked(createClient)
    .mockResolvedValue({ auth: { getUser: mockGetUser } } as unknown as Awaited<
      ReturnType<typeof createClient>
    >);
  mockGetUser.mockResolvedValue({
    data: { user: { id: "auth-actor" } },
    error: null,
  });
  await client.executeMultiple(`DELETE FROM member; UPDATE board SET visibility = 'private', team_id = NULL; DELETE FROM team_member; DELETE FROM team; UPDATE user SET is_guest = 0;
    INSERT INTO member (id, user_id, board_id, role) VALUES ('a', 'actor', 'board-a', 1), ('p', 'peer', 'board-a', 2), ('o', 'outsider', 'board-b', 0);`);
});

it.each(["actor", "peer"])(
  "returns only name and avatar for %s",
  async (id) => {
    const response = await request(id);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      user: {
        name: id === "actor" ? "Actor" : "Peer",
        avatar_url: expect.any(String),
      },
    });
    expect(response.headers.get("cache-control")).toBe("private, no-store");
  }
);

it.each(["outsider", "missing"])("does not disclose %s", async (id) => {
  const response = await request(id);
  expect(response.status).toBe(404);
  expect(await response.json()).toEqual({ message: "User not found" });
  expect(response.headers.get("cache-control")).toBe("private, no-store");
});

it("revokes profile access when shared membership is removed", async () => {
  expect((await request("peer")).status).toBe(200);
  await client.execute("DELETE FROM member WHERE user_id = 'actor'");
  expect((await request("peer")).status).toBe(404);
  expect((await request("actor")).status).toBe(200);
});

it("does not confuse a local ID with a Supabase ID", async () => {
  mockGetUser.mockResolvedValue({
    data: { user: { id: "actor" } },
    error: null,
  });
  expect((await request("actor")).status).toBe(404);
});

it("rejects missing authentication", async () => {
  mockGetUser.mockResolvedValue({ data: { user: null }, error: null });
  const response = await request("peer");
  expect(response.status).toBe(401);
  expect(response.headers.get("cache-control")).toBe("private, no-store");
});

it("allows a board guest to read a shared profile", async () => {
  await client.execute("UPDATE member SET role = 2 WHERE user_id = 'actor'");
  expect((await request("peer")).status).toBe(200);
});

it("rejects an empty ID", async () => {
  expect((await request(" ")).status).toBe(400);
});

it("does not return profile data when authentication fails", async () => {
  const spy = jest.spyOn(console, "error").mockImplementation();
  try {
    mockGetUser.mockResolvedValue({
      data: { user: null },
      error: { message: "Unavailable" },
    });
    const response = await request("peer");
    expect(response.status).toBe(503);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
  } finally {
    spy.mockRestore();
  }
});

async function shareTeam() {
  await client.executeMultiple(`
    DELETE FROM member;
    INSERT INTO team (id, name) VALUES ('shared-team', 'Shared team');
    INSERT INTO team_member (id, team_id, user_id) VALUES ('actor-team', 'shared-team', 'actor'), ('peer-team', 'shared-team', 'peer');
  `);
}

it("permits minimal profiles for a shared team without direct board grants", async () => {
  await shareTeam();
  const response = await request("peer");
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({
    user: { name: "Peer", avatar_url: expect.any(String) },
  });
  expect((await request("outsider")).status).toBe(404);
  await client.execute("DELETE FROM team_member WHERE user_id = 'actor'");
  expect((await request("peer")).status).toBe(404);
});

it("permits shared effective board profiles between direct and inherited members", async () => {
  await shareTeam();
  await client.executeMultiple(`
    DELETE FROM team_member WHERE user_id = 'peer';
    UPDATE board SET visibility = 'team', team_id = 'shared-team' WHERE id = 'board-a';
    INSERT INTO member (id, user_id, board_id, role) VALUES ('peer-direct', 'peer', 'board-a', 2);
  `);
  expect((await request("peer")).status).toBe(200);
  await client.execute(
    "UPDATE board SET visibility = 'private', team_id = NULL WHERE id = 'board-a'"
  );
  expect((await request("peer")).status).toBe(404);
});

it("denies inherited profile visibility to either an internal guest or an anonymous session", async () => {
  await shareTeam();
  expect(
    await getVisibleUserProfile("peer", "auth-actor", true)
  ).toBeUndefined();
  await client.execute("UPDATE user SET is_guest = 1 WHERE id = 'actor'");
  expect((await request("peer")).status).toBe(404);
  await client.execute("UPDATE user SET is_guest = 0 WHERE id = 'actor'");
  await client.execute("UPDATE user SET is_guest = 1 WHERE id = 'peer'");
  expect((await request("peer")).status).toBe(404);
});

it("denies an anonymous session with a null local flag shared-team-only profile access", async () => {
  await shareTeam();
  await client.execute("UPDATE user SET is_guest = NULL WHERE id = 'actor'");
  mockGetUser.mockResolvedValue({
    data: { user: { id: "auth-actor", is_anonymous: true } },
    error: null,
  });
  expect((await request("peer")).status).toBe(404);
});
