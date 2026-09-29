import { OpaqueId } from "@telephone/contracts/source";
import { sql, type Kysely, type Transaction } from "kysely";

import type { ControlSchema } from "../../storage/src/control.js";

export type PilotGrantResult = {
  kind: "issued" | "existing" | "account_ineligible" | "grant_conflict";
};

export async function issuePilotCreationGrant(
  db: r<Kysely<ControlSchema>>,
  verifiedUserId: string,
  grantId: string,
): Promise<PilotGrantResult> {
  const userId = OpaqueId.assert(verifiedUserId);
  const id = OpaqueId.assert(grantId);
  const issuedAt = new Date().toISOString();

  let busyRetries = 0;
  for (;;) {
    try {
      return await db
        .transaction()
        .execute(async (trx: wr<Transaction<ControlSchema>>) => {
          const inserted = await sql<{ id: string }>`
      INSERT INTO pilot_creation_grants (id, tenant_id, issued_at, consumed_group_id)
      SELECT ${id}, "user"."id", ${issuedAt}, NULL FROM "user"
      WHERE "user"."id" = ${userId} AND "user"."emailVerified" = 1
      ON CONFLICT (id) DO NOTHING
      RETURNING id
    `.execute(trx);
          if (inserted.rows.length === 1) return { kind: "issued" };

          const account = await sql<{ id: string }>`
      SELECT id FROM "user" WHERE id = ${userId} AND "emailVerified" = 1
    `.execute(trx);
          if (account.rows.length === 0) return { kind: "account_ineligible" };

          const existing = await trx
            .selectFrom("pilot_creation_grants")
            .select("tenant_id")
            .where("id", "=", id)
            .executeTakeFirst();
          return existing?.tenant_id === userId
            ? { kind: "existing" }
            : { kind: "grant_conflict" };
        });
    } catch (error: unknown) {
      if (
        !(
          error instanceof Error &&
          "code" in error &&
          error.code === "SQLITE_BUSY"
        ) ||
        busyRetries >= 4
      ) {
        throw error;
      }
      busyRetries++;
      await Bun.sleep(25 * busyRetries);
    }
  }
}
