import * as schema from "@/db/schema";
import { verifySession } from "@/lib/dal";
import { db } from "@/lib/db/client";
import type { User } from "@/lib/types/user";
import { pushSQLiteSchema } from "drizzle-kit/api";

export async function initializeTeamDatabase() {
  const setup = await pushSQLiteSchema(schema, db);
  await setup.apply();
  await db.$client.execute("PRAGMA foreign_keys = ON");
}

export function session(userId: User["id"] = "actor", isGuest = false) {
  jest
    .mocked(verifySession)
    .mockResolvedValue({ isAuth: true, userId, supabaseId: userId, isGuest });
}

export const guestSessions = [
  { kind: "session", isGuest: true, storedGuest: 0 },
  { kind: "local", isGuest: false, storedGuest: 1 },
  { kind: "legacy-session", isGuest: true, storedGuest: null },
];

export function beforeTeamTransaction(change: () => Promise<unknown>) {
  const transaction = db.transaction.bind(db);
  jest
    .spyOn(db, "transaction")
    .mockImplementationOnce(async (callback, config) => {
      await change();
      return transaction(callback, config);
    });
}
