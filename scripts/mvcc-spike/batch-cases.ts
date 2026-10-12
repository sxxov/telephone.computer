import assert from "node:assert/strict";
import type { ControlDb } from "@server/common/control-db/client";
import { sql } from "kysely";
import { groupEpoch, settleConcurrent, type MvccFixtures } from "./fixtures";
import { MVCC_COMPAT_BATCHES_PER_WRITER } from "./limits";

export async function runMvccBatchRace(
  control: ControlDb,
  peers: readonly ControlDb[],
  fixture: r<MvccFixtures>,
  signal: AbortSignal,
) {
  const before = await groupEpoch(control, fixture.groupId);
  await settleConcurrent(
    peers.map(async (peer, writer) => {
      for (
        let iteration = 0;
        iteration < MVCC_COMPAT_BATCHES_PER_WRITER;
        iteration++
      ) {
        signal.throwIfAborted();
        await peer.withWriteRetry(
          () =>
            peer.batch([
              iteration % 2 === 0
                ? peer.db
                    .updateTable("groups")
                    .set({ access_epoch: sql`access_epoch + 1` })
                    .where("id", "=", fixture.groupId)
                : peer.db.insertInto("pilot_grants").values({
                    id: `compat-batch-${writer}-${iteration}`,
                    tenant_id: `compat-writer-${writer}`,
                    issued_at: iteration,
                    consumed_group_id: null,
                  }),
            ]),
          signal,
        );
      }
    }),
  );
  const independent = MVCC_COMPAT_BATCHES_PER_WRITER / 2;
  assert.equal(
    await groupEpoch(control, fixture.groupId),
    before + peers.length * independent,
  );
  const rows = await control.db
    .selectFrom("pilot_grants")
    .select(["id", "tenant_id", "issued_at", "consumed_group_id"])
    .where("id", "like", "compat-batch-%")
    .orderBy("id")
    .execute();
  const expected = peers
    .flatMap((_, writer) =>
      Array.from({ length: independent }, (_, index) => ({
        id: `compat-batch-${writer}-${index * 2 + 1}`,
        tenant_id: `compat-writer-${writer}`,
        issued_at: index * 2 + 1,
        consumed_group_id: null,
      })),
    )
    .sort((left, right) => left.id.localeCompare(right.id));
  assert.deepEqual(rows, expected);
  return {
    writers: peers.length,
    batches: peers.length * MVCC_COMPAT_BATCHES_PER_WRITER,
    sharedUpdates: peers.length * independent,
    independentRows: rows.length,
  };
}
