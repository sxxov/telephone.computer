import { sql, type Kysely, type Migration, type Transaction } from "kysely";
import {
  observedContextProofDigest,
  readObservedContextProof,
  type ObservedContextUse,
  type StoredObservedContextProof,
} from "../../src/observed-context-proof.js";

export const OBSERVED_CONTEXT_PROOF_TABLES = {
  observed_snapshot_context_proofs: `CREATE TABLE observed_snapshot_context_proofs (
    tenant_id TEXT NOT NULL CHECK(length(CAST(tenant_id AS BLOB)) BETWEEN 1 AND 1024),
    database_name TEXT NOT NULL CHECK(length(CAST(database_name AS BLOB)) BETWEEN 1 AND 64),
    batch_id TEXT NOT NULL CHECK(length(CAST(batch_id AS BLOB)) BETWEEN 1 AND 1024),
    member_index INTEGER NOT NULL CHECK(typeof(member_index)='integer' AND member_index BETWEEN 0 AND 99),
    snapshot_id TEXT NOT NULL CHECK(length(snapshot_id)=64 AND snapshot_id NOT GLOB '*[^0-9a-f]*'),
    snapshot_ordinal INTEGER NOT NULL CHECK(typeof(snapshot_ordinal)='integer' AND snapshot_ordinal BETWEEN 0 AND 99 AND snapshot_ordinal=member_index),
    work_key TEXT NOT NULL CHECK(length(work_key)=64 AND work_key NOT GLOB '*[^0-9a-f]*'),
    proof_payload TEXT NOT NULL CHECK(length(CAST(proof_payload AS BLOB)) BETWEEN 1 AND 4096),
    proof_digest TEXT NOT NULL CHECK(length(proof_digest)=64 AND proof_digest NOT GLOB '*[^0-9a-f]*'),
    created_at TEXT NOT NULL CHECK(length(CAST(created_at AS BLOB))=24 AND created_at GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]:[0-9][0-9].[0-9][0-9][0-9]Z'),
    PRIMARY KEY(tenant_id,database_name,batch_id,member_index),
    FOREIGN KEY(snapshot_id,snapshot_ordinal,tenant_id,database_name,batch_id,member_index,work_key)
      REFERENCES snapshot_work_uses(snapshot_id,snapshot_ordinal,tenant_id,database_name,batch_id,member_index,work_key)
  )`,
};
export const OBSERVED_CONTEXT_PROOF_INDEXES = [
  {
    name: "observed_snapshots_batch",
    table: "observed_snapshots",
    columns: ["tenant_id", "database_name", "batch_id"],
    definition:
      "CREATE UNIQUE INDEX observed_snapshots_batch ON observed_snapshots(tenant_id,database_name,batch_id)",
  },
  {
    name: "snapshot_work_uses_context_parent",
    table: "snapshot_work_uses",
    columns: [
      "snapshot_id",
      "snapshot_ordinal",
      "tenant_id",
      "database_name",
      "batch_id",
      "member_index",
      "work_key",
    ],
    definition:
      "CREATE UNIQUE INDEX snapshot_work_uses_context_parent ON snapshot_work_uses(snapshot_id,snapshot_ordinal,tenant_id,database_name,batch_id,member_index,work_key)",
  },
];

interface LegacySnapshot {
  snapshot_id: string;
  tenant_id: string;
  database_name: string;
  batch_id: string;
  context_proof_payload: string;
  created_at: string;
}

export const tenantObservedContextProofsMigration: Migration = {
  async up(db: wr<Kysely<Record<string, unknown>>>): Promise<void> {
    await db
      .transaction()
      .execute(async (trx: wr<Transaction<Record<string, unknown>>>) => {
        const integrity = await sql`PRAGMA foreign_key_check`.execute(trx);
        const duplicates =
          await sql`SELECT 1 FROM observed_snapshots GROUP BY tenant_id,database_name,batch_id HAVING count(*)>1 LIMIT 1`.execute(
            trx,
          );
        const terminals =
          await sql`SELECT 1 FROM batch_terminals WHERE member_count>1 LIMIT 1`.execute(
            trx,
          );
        if (
          integrity.rows.length !== 0 ||
          duplicates.rows.length !== 0 ||
          terminals.rows.length !== 0
        )
          throw new Error(
            "Observed context backfill requires unambiguous legacy history",
          );
        for (const index of OBSERVED_CONTEXT_PROOF_INDEXES)
          await sql.raw(index.definition).execute(trx);
        await sql
          .raw(OBSERVED_CONTEXT_PROOF_TABLES.observed_snapshot_context_proofs)
          .execute(trx);
        await sql`CREATE TRIGGER ${sql.id("observed_snapshot_context_proofs_immutable")} BEFORE UPDATE ON ${sql.id("observed_snapshot_context_proofs")}
        BEGIN SELECT RAISE(ABORT,'Observed work history is immutable'); END`.execute(
          trx,
        );
        let after = "";
        while (true) {
          const page =
            await sql<LegacySnapshot>`SELECT snapshot_id,tenant_id,database_name,batch_id,context_proof_payload,created_at FROM observed_snapshots WHERE snapshot_id>${after} ORDER BY snapshot_id LIMIT 100`.execute(
              trx,
            );
          for (const snapshot of page.rows) {
            const uses =
              await sql<ObservedContextUse>`SELECT * FROM snapshot_work_uses WHERE snapshot_id=${snapshot.snapshot_id} ORDER BY member_index LIMIT 2`.execute(
                trx,
              );
            const first = await sql<{
              member_index: number;
            }>`SELECT member_index FROM observed_snapshot_admitted_sources WHERE snapshot_id=${snapshot.snapshot_id} ORDER BY member_index LIMIT 1`.execute(
              trx,
            );
            const use = uses.rows[0];
            const proof = readObservedContextProof(
              snapshot.context_proof_payload,
            );
            if (
              uses.rows.length !== 1 ||
              use === undefined ||
              proof === null ||
              use.tenant_id !== snapshot.tenant_id ||
              use.database_name !== snapshot.database_name ||
              use.batch_id !== snapshot.batch_id ||
              use.snapshot_ordinal !== use.member_index ||
              use.member_index !== first.rows[0]?.member_index
            )
              throw new Error(
                "Observed context backfill requires one exact canonical anchor",
              );
            const digest = observedContextProofDigest(
              {
                tenantId: snapshot.tenant_id,
                databaseName: snapshot.database_name,
                batchId: snapshot.batch_id,
                snapshotId: snapshot.snapshot_id,
              },
              use.member_index,
              use.work_key,
              proof,
            );
            await sql`INSERT INTO observed_snapshot_context_proofs(tenant_id,database_name,batch_id,member_index,snapshot_id,snapshot_ordinal,work_key,proof_payload,proof_digest,created_at)
            VALUES(${use.tenant_id},${use.database_name},${use.batch_id},${use.member_index},${use.snapshot_id},${use.snapshot_ordinal},${use.work_key},${snapshot.context_proof_payload},${digest},${snapshot.created_at})`.execute(
              trx,
            );
          }
          const last = page.rows.at(-1);
          if (page.rows.length < 100 || last === undefined) break;
          after = last.snapshot_id;
        }
        if (
          (await sql`PRAGMA foreign_key_check`.execute(trx)).rows.length !== 0
        )
          throw new Error(
            "Observed context backfill requires valid foreign keys",
          );
      });
  },
  async down(db: wr<Kysely<Record<string, unknown>>>): Promise<void> {
    await db
      .transaction()
      .execute(async (trx: wr<Transaction<Record<string, unknown>>>) => {
        const multiple =
          await sql`SELECT 1 FROM observed_snapshot_context_proofs GROUP BY snapshot_id HAVING count(*)>1 LIMIT 1`.execute(
            trx,
          );
        const terminals =
          await sql`SELECT 1 FROM batch_terminals WHERE member_count>1 LIMIT 1`.execute(
            trx,
          );
        if (
          multiple.rows.length !== 0 ||
          terminals.rows.length !== 0 ||
          (await sql`PRAGMA foreign_key_check`.execute(trx)).rows.length !== 0
        )
          throw new Error("Cannot remove unique observed context history");
        let after = "";
        while (true) {
          const page =
            await sql<LegacySnapshot>`SELECT snapshot_id,tenant_id,database_name,batch_id,context_proof_payload,created_at FROM observed_snapshots WHERE snapshot_id>${after} ORDER BY snapshot_id LIMIT 100`.execute(
              trx,
            );
          for (const snapshot of page.rows) {
            const saved =
              await sql<StoredObservedContextProof>`SELECT * FROM observed_snapshot_context_proofs WHERE snapshot_id=${snapshot.snapshot_id} LIMIT 2`.execute(
                trx,
              );
            const uses =
              await sql<ObservedContextUse>`SELECT * FROM snapshot_work_uses WHERE snapshot_id=${snapshot.snapshot_id} LIMIT 2`.execute(
                trx,
              );
            const first = await sql<{
              member_index: number;
            }>`SELECT member_index FROM observed_snapshot_admitted_sources WHERE snapshot_id=${snapshot.snapshot_id} ORDER BY member_index LIMIT 1`.execute(
              trx,
            );
            const child = saved.rows[0];
            const use = uses.rows[0];
            const proof = readObservedContextProof(
              snapshot.context_proof_payload,
            );
            if (
              saved.rows.length !== 1 ||
              uses.rows.length !== 1 ||
              child === undefined ||
              use === undefined ||
              proof === null ||
              child.proof_payload !== snapshot.context_proof_payload ||
              child.member_index !== use.member_index ||
              use.member_index !== first.rows[0]?.member_index ||
              child.snapshot_ordinal !== use.snapshot_ordinal ||
              child.work_key !== use.work_key ||
              child.proof_digest !==
                observedContextProofDigest(
                  {
                    tenantId: snapshot.tenant_id,
                    databaseName: snapshot.database_name,
                    batchId: snapshot.batch_id,
                    snapshotId: snapshot.snapshot_id,
                  },
                  use.member_index,
                  use.work_key,
                  proof,
                )
            )
              throw new Error("Cannot remove unique observed context history");
          }
          const last = page.rows.at(-1);
          if (page.rows.length < 100 || last === undefined) break;
          after = last.snapshot_id;
        }
        await sql`DROP TRIGGER observed_snapshot_context_proofs_immutable`.execute(
          trx,
        );
        await sql`DROP TABLE observed_snapshot_context_proofs`.execute(trx);
        for (const index of [...OBSERVED_CONTEXT_PROOF_INDEXES].reverse())
          await sql`DROP INDEX ${sql.id(index.name)}`.execute(trx);
      });
  },
};
