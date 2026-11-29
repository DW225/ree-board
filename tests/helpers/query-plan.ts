import type { Client } from "@libsql/client";

/** Explains the SQL emitted by a real production query, without replacing its result. */
export async function explainQuery(
  client: Client,
  query: () => Promise<unknown>
) {
  const execute = jest.spyOn(client, "execute");
  let statement: Parameters<Client["execute"]>[0] | undefined;
  try {
    await query();
    statement = execute.mock.calls[0]?.[0];
  } finally {
    execute.mockRestore();
  }
  if (!statement) throw new Error("The query did not execute SQL.");
  const input = typeof statement === "string" ? { sql: statement } : statement;
  const { rows } = await client.execute({
    ...input,
    sql: `EXPLAIN QUERY PLAN ${input.sql}`,
  });
  return rows.map(({ detail }) => String(detail));
}
