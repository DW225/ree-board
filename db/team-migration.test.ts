import { createClient } from "@libsql/client";
import { drizzle } from "drizzle-orm/libsql";
import { migrate } from "drizzle-orm/libsql/migrator";
import {
  cpSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

interface MigrationEntry {
  idx: number;
  tag: string;
}
let directory: string;
let client: ReturnType<typeof createClient>;
let cleanupDirectory: string | undefined;
let cleanupClient: ReturnType<typeof createClient> | undefined;
let db: ReturnType<typeof drizzle>;
let journal: { entries: MigrationEntry[] };
async function migrateCurrent() {
  writeFileSync(join(directory, "meta/_journal.json"), JSON.stringify(journal));
  await migrate(db, { migrationsFolder: directory });
}
const childState = async () =>
  Promise.all(
    ["member", "team_member", "post", "vote", "action", "links"].map(
      async (table) =>
        (await client.execute(`SELECT * FROM ${table} ORDER BY id`)).rows
    )
  );

beforeEach(async () => {
  cleanupDirectory = undefined;
  cleanupClient = undefined;
  directory = mkdtempSync(join(tmpdir(), "ree-team-migration-"));
  cleanupDirectory = directory;
  cpSync(join(process.cwd(), "drizzle"), directory, { recursive: true });
  client = createClient({ url: `file:${join(directory, "test.db")}` });
  cleanupClient = client;
  db = drizzle(client);
  journal = JSON.parse(
    readFileSync(join(process.cwd(), "drizzle/meta/_journal.json"), "utf8")
  );
  writeFileSync(
    join(directory, "meta/_journal.json"),
    JSON.stringify({
      ...journal,
      entries: journal.entries.filter(({ idx }) => idx <= 9),
    })
  );
  await client.execute("PRAGMA foreign_keys = ON");
  await migrate(db, { migrationsFolder: directory });
  await client.executeMultiple(`
    INSERT INTO user (id, name, email, supabase_id) VALUES ('legacy-user', 'Legacy user', 'legacy@example.invalid', 'legacy-user');
    INSERT INTO team (id, name) VALUES ('legacy-team', 'Legacy team');
    INSERT INTO team_member (id, team_id, user_id, role) VALUES ('legacy-owner', 'legacy-team', 'legacy-user', 'owner');
    INSERT INTO board (id, title, state, visibility, team_id, user_id) VALUES ('legacy-board', 'Retained board', 1, 'team', 'legacy-team', 'legacy-user');
    INSERT INTO board (id, title, state, visibility) VALUES ('legacy-label', 'Unassigned label', 0, 'team');
    INSERT INTO member (id, board_id, user_id, role) VALUES ('legacy-direct', 'legacy-board', 'legacy-user', 2), ('legacy-label-owner', 'legacy-label', 'legacy-user', 0);
    INSERT INTO post (id, content, board_id, user_id, post_type) VALUES ('legacy-post', 'Keep this content', 'legacy-board', 'legacy-user', 0);
    INSERT INTO vote (id, post_id, board_id, user_id) VALUES ('legacy-vote', 'legacy-post', 'legacy-board', 'legacy-user');
    INSERT INTO action (id, post_id, board_id, user_id) VALUES ('legacy-task', 'legacy-post', 'legacy-board', 'legacy-user');
    INSERT INTO links (board_id, token, role, creator) VALUES ('legacy-board', 'legacy-board-link', 1, 'legacy-user');
    INSERT INTO team_invitation (id, team_id, email, token_hash, invited_by, expires_at, created_at)
      VALUES ('legacy-future', 'legacy-team', 'future@example.invalid', 'legacy-future-hash', 'legacy-user', 4102444800, 1700000000),
             ('legacy-expired', 'legacy-team', 'expired@example.invalid', 'legacy-expired-hash', NULL, 1600000000, 1500000000);
  `);
});
afterEach(() => {
  try {
    cleanupClient?.close();
  } finally {
    if (cleanupDirectory) {
      rmSync(cleanupDirectory, { recursive: true, force: true });
    }
  }
});

it("converts recipient invitations into expired links while preserving their identity and creator", async () => {
  await migrateCurrent();
  expect(
    (
      await client.execute(
        "SELECT id, team_id, token_hash, invited_by, expires_at, created_at FROM team_invitation ORDER BY id"
      )
    ).rows
  ).toEqual([
    {
      id: "legacy-expired",
      team_id: "legacy-team",
      token_hash: "legacy-expired-hash",
      invited_by: null,
      expires_at: 0,
      created_at: 1500000000,
    },
    {
      id: "legacy-future",
      team_id: "legacy-team",
      token_hash: "legacy-future-hash",
      invited_by: "legacy-user",
      expires_at: 0,
      created_at: 1700000000,
    },
  ]);
});

it("accepts reusable email-free links, supports Never, and rejects duplicate hashes", async () => {
  await migrateCurrent();
  await client.executeMultiple(`
    INSERT INTO team_invitation (id,team_id,token_hash) VALUES ('new-never','legacy-team','new-never-hash');
    INSERT INTO team_invitation (id,team_id,token_hash,expires_at) VALUES ('new-timed','legacy-team','new-timed-hash',4102444800);
  `);
  expect(
    (
      await client.execute(
        "SELECT id,expires_at FROM team_invitation WHERE id LIKE 'new-%' ORDER BY id"
      )
    ).rows
  ).toEqual([
    { id: "new-never", expires_at: null },
    { id: "new-timed", expires_at: 4102444800 },
  ]);
  await expect(
    client.execute(
      "INSERT INTO team_invitation(id,team_id,token_hash) VALUES ('duplicate','legacy-team','new-never-hash')"
    )
  ).rejects.toThrow(/UNIQUE/);
  expect(
    (await client.execute("PRAGMA table_info(team_invitation)")).rows.map(
      ({ name }) => name
    )
  ).not.toContain("email");
  expect(
    (
      await client.execute(
        "EXPLAIN QUERY PLAN SELECT id FROM team_invitation WHERE team_id = 'legacy-team'"
      )
    ).rows
  ).toEqual([
    expect.objectContaining({
      detail: expect.stringContaining(
        "USING INDEX team_invitations_team_id_index"
      ),
    }),
  ]);
});

it("preserves all child data and normalizes unassigned Team labels through the actual migration runner", async () => {
  const before = await childState();
  const boardBefore = (
    await client.execute("SELECT * FROM board WHERE id = 'legacy-board'")
  ).rows;
  await migrateCurrent();
  expect(
    (
      await client.execute(
        "SELECT id,title,visibility,team_id FROM board ORDER BY id"
      )
    ).rows
  ).toEqual([
    {
      id: "legacy-board",
      title: "Retained board",
      visibility: "team",
      team_id: "legacy-team",
    },
    {
      id: "legacy-label",
      title: "Unassigned label",
      visibility: "private",
      team_id: null,
    },
  ]);
  expect(
    (await client.execute("SELECT * FROM board WHERE id = 'legacy-board'")).rows
  ).toEqual(boardBefore);
  expect(await childState()).toEqual(before);
  expect((await client.execute("PRAGMA foreign_key_check")).rows).toEqual([]);
  expect((await client.execute("PRAGMA foreign_keys")).rows).toEqual([
    { foreign_keys: 1 },
  ]);
  const history = (
    await client.execute(
      "SELECT * FROM __drizzle_migrations ORDER BY created_at"
    )
  ).rows;
  expect(history).toHaveLength(journal.entries.length);
  await migrateCurrent();
  expect(
    (
      await client.execute(
        "SELECT * FROM __drizzle_migrations ORDER BY created_at"
      )
    ).rows
  ).toEqual(history);
  await expect(
    client.execute(
      "INSERT INTO post(id,content,board_id,post_type) VALUES ('bad-child','Rejected','missing-board',0)"
    )
  ).rejects.toThrow(/FOREIGN KEY/);
});

it("retains creator SET NULL, team cascade, and board RESTRICT foreign-key behavior after migration", async () => {
  await migrateCurrent();
  await client.execute("DELETE FROM user WHERE id = 'legacy-user'");
  expect(
    (
      await client.execute(
        "SELECT invited_by FROM team_invitation WHERE id = 'legacy-future'"
      )
    ).rows
  ).toEqual([{ invited_by: null }]);
  await expect(
    client.execute("DELETE FROM team WHERE id = 'legacy-team'")
  ).rejects.toThrow(/FOREIGN KEY/);
  await client.execute("DELETE FROM board WHERE id = 'legacy-board'");
  await client.execute("DELETE FROM team WHERE id = 'legacy-team'");
  expect((await client.execute("SELECT id FROM team_invitation")).rows).toEqual(
    []
  );
  expect((await client.execute("SELECT id FROM team_member")).rows).toEqual([]);
});

it.each([
  "UPDATE board SET visibility = 'private' WHERE id = 'legacy-board'",
  "UPDATE board SET visibility = 'unknown' WHERE id = 'legacy-board'",
  "PRAGMA foreign_keys = OFF; UPDATE board SET team_id = 'missing-team' WHERE id = 'legacy-board'; PRAGMA foreign_keys = ON;",
])(
  "rejects inconsistent legacy data before changing it: %s",
  async (corrupt) => {
    await client.executeMultiple(corrupt);
    const before = (await client.execute("SELECT * FROM board ORDER BY id"))
      .rows;
    const children = await childState();
    const invitations = (
      await client.execute("SELECT * FROM team_invitation ORDER BY id")
    ).rows;
    const history = (
      await client.execute(
        "SELECT * FROM __drizzle_migrations ORDER BY created_at"
      )
    ).rows;
    await expect(migrateCurrent()).rejects.toThrow(
      /board_visibility_preflight/
    );
    expect(
      (await client.execute("SELECT * FROM board ORDER BY id")).rows
    ).toEqual(before);
    expect(await childState()).toEqual(children);
    expect(
      (await client.execute("SELECT * FROM team_invitation ORDER BY id")).rows
    ).toEqual(invitations);
    expect(
      (await client.execute("PRAGMA table_info(team_invitation)")).rows.map(
        ({ name }) => name
      )
    ).toContain("email");
    expect(
      (
        await client.execute(
          "SELECT * FROM __drizzle_migrations ORDER BY created_at"
        )
      ).rows
    ).toEqual(history);
    expect((await client.execute("PRAGMA foreign_keys")).rows).toEqual([
      { foreign_keys: 1 },
    ]);

    await client.execute(
      "UPDATE board SET visibility = 'team', team_id = 'legacy-team' WHERE id = 'legacy-board'"
    );
    await migrateCurrent();
    expect(
      (
        await client.execute(
          "SELECT id, visibility, team_id FROM board ORDER BY id"
        )
      ).rows
    ).toEqual([
      { id: "legacy-board", visibility: "team", team_id: "legacy-team" },
      { id: "legacy-label", visibility: "private", team_id: null },
    ]);
    expect(await childState()).toEqual(children);
    expect(
      (await client.execute("SELECT * FROM team_invitation ORDER BY id")).rows
    ).toEqual(
      invitations.map(
        ({ id, team_id, token_hash, invited_by, created_at }) => ({
          id,
          team_id,
          token_hash,
          invited_by,
          expires_at: 0,
          created_at,
        })
      )
    );
    expect(
      (
        await client.execute(
          "SELECT * FROM __drizzle_migrations ORDER BY created_at"
        )
      ).rows
    ).toHaveLength(journal.entries.length);
    expect((await client.execute("PRAGMA foreign_key_check")).rows).toEqual([]);
  }
);

it("enforces visibility and valid-team constraints after migration", async () => {
  await migrateCurrent();
  for (const access of [
    "'private', 'legacy-team'",
    "'team', NULL",
    "'unknown', NULL",
  ]) {
    await expect(
      client.execute(
        `INSERT INTO board(id,title,state,visibility,team_id) VALUES ('invalid','Invalid',0,${access})`
      )
    ).rejects.toThrow(/CHECK/);
  }
  await expect(
    client.execute(
      "INSERT INTO board(id,title,state,visibility,team_id) VALUES ('invalid','Invalid',0,'team','missing-team')"
    )
  ).rejects.toThrow(/FOREIGN KEY/);
});
