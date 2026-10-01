import {
  RegisterIngestDevice,
  type RegisterIngestDeviceResult,
} from "@telephone/contracts/control";
import { OpaqueId } from "@telephone/contracts/source";
import type { Kysely, OnConflictBuilder, Transaction } from "kysely";

import type { ControlSchema } from "../../storage/src/control.js";

export async function registerIngestDevice(
  db: wr<Kysely<ControlSchema>>,
  actorId: string,
  authenticatedSessionId: string,
  proposed: r<RegisterIngestDevice>,
): Promise<RegisterIngestDeviceResult | { kind: "unauthorized" }> {
  const actor = OpaqueId.assert(actorId);
  const sessionId = OpaqueId.assert(authenticatedSessionId);
  const { installationId, registrationId } =
    RegisterIngestDevice.assert(proposed);

  return db
    .transaction()
    .execute(async (trx: wr<Transaction<ControlSchema>>) => {
      const session = await trx
        .selectFrom("session")
        .select(["userId", "expiresAt"])
        .where("id", "=", sessionId)
        .executeTakeFirst();
      const now = Date.now();
      const expiresAt =
        session === undefined ? NaN : Date.parse(session.expiresAt);
      if (
        session?.userId !== actor ||
        !Number.isFinite(expiresAt) ||
        new Date(expiresAt).toISOString() !== session.expiresAt ||
        expiresAt <= now
      ) {
        return { kind: "unauthorized" };
      }

      if (registrationId === undefined) {
        await trx
          .insertInto("ingest_devices")
          .values({
            id: crypto.randomUUID(),
            user_id: actor,
            installation_id: installationId,
            created_at: new Date(now).toISOString(),
            revoked_at: null,
          })
          .onConflict(
            (
              conflict: re<OnConflictBuilder<ControlSchema, "ingest_devices">>,
            ) => conflict.columns(["user_id", "installation_id"]).doNothing(),
          )
          .execute();
      }
      const existing = await trx
        .selectFrom("ingest_devices")
        .select(["id", "revoked_at"])
        .where("user_id", "=", actor)
        .where("installation_id", "=", installationId)
        .executeTakeFirst();
      if (
        existing === undefined ||
        existing.revoked_at !== null ||
        (registrationId !== undefined && existing.id !== registrationId)
      ) {
        return { kind: "registration_conflict" };
      }
      return { kind: "registered", registrationId: existing.id };
    });
}
