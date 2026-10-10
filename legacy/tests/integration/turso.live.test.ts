import { describeLive } from "../../../tests/support/live.js";
import { expect, test } from "bun:test";

import { Kysely, sql } from "kysely";
import { LibsqlDialect } from "kysely-libsql";
import {
  sourceParentKey,
  sourcePartKey,
  type SourceMessageRef,
} from "../../../packages/contracts/src/source.js";

import { migrateTenant } from "../../packages/storage/src/migrate.js";
import {
  TenantWriter,
  type CommitMemoryInput,
  type TenantSchema,
} from "../../packages/storage/src/tenant.js";

describeLive(
  "hosted tenant database",
  ["TURSO_TEST_DATABASE_URL", "TURSO_TEST_DATABASE_AUTH_TOKEN"],
  () => {
    test("hosted tenant receipts, fences and filtered vectors", async () => {
      const trustedTestUrl = process.env.TURSO_TEST_DATABASE_URL;
      const sqlAuthToken = process.env.TURSO_TEST_DATABASE_AUTH_TOKEN;

      if (
        trustedTestUrl === undefined ||
        !trustedTestUrl.startsWith("libsql://")
      ) {
        throw new Error("TURSO_TEST_DATABASE_URL must be a hosted libsql URL");
      }
      if (sqlAuthToken === undefined || sqlAuthToken.length === 0) {
        throw new Error("TURSO_TEST_DATABASE_AUTH_TOKEN is required");
      }

      const first = new Kysely<TenantSchema>({
        dialect: new LibsqlDialect({
          url: trustedTestUrl,
          authToken: sqlAuthToken,
        }),
      });
      const second = new Kysely<TenantSchema>({
        dialect: new LibsqlDialect({
          url: trustedTestUrl,
          authToken: sqlAuthToken,
        }),
      });
      let firstWriter: TenantWriter | undefined;
      let secondWriter: TenantWriter | undefined;

      try {
        await migrateTenant(first);
        await sql`PRAGMA foreign_keys = ON`.execute(first);
        await sql`PRAGMA foreign_keys = ON`.execute(second);
        await expect(
          second
            .insertInto("memory_citations")
            .values({
              memory_id: "absent-memory",
              source_ref_id: "absent-source",
            })
            .execute(),
        ).rejects.toThrow();

        const sources = ["race", "current", "deleted", "superseded"] as const;
        for (const source of sources) {
          const sourceRef: SourceMessageRef = {
            chat: {
              network: "whatsapp",
              accountId: "synthetic-account",
              conversationId: "synthetic-chat",
            },
            messageId: `message-${source}`,
          };
          const messageKey = sourcePartKey(sourceRef);
          const parentKey = sourceParentKey(sourceRef);
          await first
            .insertInto("source_refs")
            .values({
              id: `source-${source}`,
              message_key: messageKey,
              connection_id: "synthetic-connection",
              network: "whatsapp",
              account_id: "synthetic-account",
              realm_id: null,
              conversation_id: "synthetic-chat",
              message_id: sourceRef.messageId,
              revision_id: "revision-1",
              observed_at: "2026-09-28T00:00:00.000Z",
              parent_key: parentKey,
              part_present: 0,
              part_id: null,
              status: "present",
            })
            .execute();
          await first
            .insertInto("source_heads")
            .values({
              message_key: messageKey,
              current_source_ref_id: `source-${source}`,
            })
            .execute();
          await sql`INSERT INTO source_parent_heads (parent_key, status, generation, revision_id, changed_at)
            VALUES (${parentKey}, 'active', 1, 'revision-1', '2026-09-28T00:00:00.000Z')`.execute(
            first,
          );
        }

        firstWriter = new TenantWriter(first);
        secondWriter = new TenantWriter(second);

        const raceMemory: CommitMemoryInput["memory"] = {
          id: "memory-race-a",
          connectionId: "synthetic-connection",
          network: "whatsapp",
          accountId: "synthetic-account",
          realmId: null,
          conversationId: "synthetic-chat",
          content: "Synthetic race memory",
          recordedAt: "2026-09-28T00:01:00.000Z",
          sourceStartAt: "2026-09-28T00:00:00.000Z",
          sourceEndAt: "2026-09-29T00:00:00.000Z",
          extractionVersion: "synthetic-v1",
        };
        const raceResults = await Promise.all([
          firstWriter.commitMemory({
            jobKey: "job-race",
            receiptId: "receipt-race-a",
            fundingGroupId: "synthetic-paid-group",
            workerFence: 0,
            memory: raceMemory,
            sourceRefIds: ["source-race"],
            calendarEntries: [],
          }),
          secondWriter.commitMemory({
            jobKey: "job-race",
            receiptId: "receipt-race-b",
            fundingGroupId: "synthetic-paid-group",
            workerFence: 0,
            memory: { ...raceMemory, id: "memory-race-b" },
            sourceRefIds: ["source-race"],
            calendarEntries: [],
          }),
        ]);
        expect(
          raceResults
            .map((result: r<(typeof raceResults)[number]>) => result.kind)
            .sort(),
        ).toEqual(["committed", "duplicate"]);
        const durableRace = await first
          .selectFrom("processing_receipts")
          .select(["receipt_id", "memory_id", "outcome"])
          .where("job_key", "=", "job-race")
          .executeTakeFirstOrThrow();
        expect(
          durableRace.memory_id === "memory-race-a" ||
            durableRace.memory_id === "memory-race-b",
        ).toBe(true);
        expect(durableRace.outcome).toBe("memory");
        expect(
          await firstWriter.commitMemory({
            jobKey: "job-race",
            receiptId: "receipt-lost-ack-retry",
            fundingGroupId: "synthetic-paid-group",
            workerFence: 0,
            memory: { ...raceMemory, id: "memory-lost-ack-retry" },
            sourceRefIds: ["source-race"],
            calendarEntries: [],
          }),
        ).toEqual({ kind: "duplicate", receiptId: durableRace.receipt_id });
        expect(
          await first
            .selectFrom("memory_events")
            .select("id")
            .where("id", "in", ["memory-race-a", "memory-race-b"])
            .execute(),
        ).toHaveLength(1);

        const revisedRace: SourceMessageRef = {
          chat: {
            network: "whatsapp",
            accountId: "synthetic-account",
            conversationId: "synthetic-chat",
          },
          messageId: "message-race",
        };
        const revisedMessageKey = sourcePartKey(revisedRace);
        const revisedParentKey = sourceParentKey(revisedRace);
        await first
          .updateTable("worker_fence")
          .set({ generation: 1 })
          .where("id", "=", 1)
          .execute();
        expect(
          await secondWriter.commitMemory({
            jobKey: "job-stale-fence",
            receiptId: "receipt-stale-fence",
            fundingGroupId: "synthetic-paid-group",
            workerFence: 0,
            memory: { ...raceMemory, id: "memory-stale-fence" },
            sourceRefIds: ["source-current"],
            calendarEntries: [],
          }),
        ).toEqual({ kind: "stale_fence" });
        expect(
          await first
            .selectFrom("processing_receipts")
            .select("job_key")
            .where("job_key", "=", "job-stale-fence")
            .execute(),
        ).toEqual([]);

        await expect(
          firstWriter.commitMemory({
            jobKey: "job-rollback",
            receiptId: "receipt-rollback",
            fundingGroupId: "synthetic-paid-group",
            workerFence: 1,
            memory: { ...raceMemory, id: "memory-rollback" },
            sourceRefIds: ["source-current", "source-current"],
            calendarEntries: [],
          }),
        ).rejects.toThrow();
        expect(
          await first
            .selectFrom("processing_receipts")
            .select("job_key")
            .where("job_key", "=", "job-rollback")
            .execute(),
        ).toEqual([]);

        await first
          .insertInto("source_refs")
          .values({
            id: "source-race-v2",
            message_key: revisedMessageKey,
            connection_id: "synthetic-connection",
            network: "whatsapp",
            account_id: "synthetic-account",
            realm_id: null,
            conversation_id: "synthetic-chat",
            message_id: "message-race",
            revision_id: "revision-2",
            observed_at: "2026-09-28T00:02:00.000Z",
            parent_key: revisedParentKey,
            part_present: 0,
            part_id: null,
            status: "present",
          })
          .execute();
        await first
          .updateTable("source_heads")
          .set({ current_source_ref_id: "source-race-v2" })
          .where("message_key", "=", revisedMessageKey)
          .execute();
        await first
          .updateTable("source_parent_heads")
          .set({
            generation: 2,
            revision_id: "revision-2",
            changed_at: "2026-09-28T00:02:00.000Z",
          })
          .where("parent_key", "=", revisedParentKey)
          .execute();
        expect(
          await secondWriter.commitMemory({
            jobKey: "job-stale-source",
            receiptId: "receipt-stale-source",
            fundingGroupId: "synthetic-paid-group",
            workerFence: 1,
            memory: { ...raceMemory, id: "memory-stale-source" },
            sourceRefIds: ["source-race"],
            calendarEntries: [],
          }),
        ).toEqual({ kind: "stale_source" });

        await sql`CREATE TABLE proof_vectors (
          memory_id TEXT PRIMARY KEY REFERENCES memory_events (id),
          model_id TEXT NOT NULL,
          embedding F32_BLOB(2) NOT NULL
        )`.execute(first);
        await sql`CREATE INDEX proof_vectors_idx
          ON proof_vectors (libsql_vector_idx(embedding))`.execute(first);

        const vectors = [
          { source: "current", vector: "[1,0]" },
          { source: "deleted", vector: "[0.99,0.01]" },
          { source: "superseded", vector: "[0.98,0.02]" },
        ] as const;
        for (const item of vectors) {
          const memoryId = `memory-${item.source}`;
          expect(
            await firstWriter.commitMemory({
              jobKey: `job-${item.source}`,
              receiptId: `receipt-${item.source}`,
              fundingGroupId: "synthetic-paid-group",
              workerFence: 1,
              memory: {
                ...raceMemory,
                id: memoryId,
                content: `Synthetic ${item.source} memory`,
              },
              sourceRefIds: [`source-${item.source}`],
              calendarEntries: [],
            }),
          ).toEqual({ kind: "committed", receiptId: `receipt-${item.source}` });
          await sql`INSERT INTO proof_vectors (memory_id, model_id, embedding)
            VALUES (${memoryId}, ${"synthetic-model-v1"}, vector32(${item.vector}))`.execute(
            first,
          );
        }

        expect(
          await secondWriter.invalidateSource(
            "source-deleted",
            "source_deleted",
            "2026-09-28T00:02:00.000Z",
          ),
        ).toBe(1);
        await first
          .insertInto("memory_supersessions")
          .values({
            old_memory_id: "memory-superseded",
            new_memory_id: "memory-current",
          })
          .execute();
        await first
          .deleteFrom("memory_active")
          .where("memory_id", "=", "memory-superseded")
          .execute();

        const nearest = await sql<{ id: number }>`SELECT id FROM vector_top_k(
          'proof_vectors_idx', vector32(${"[1,0]"}), 3
        )`.execute(second);
        expect(nearest.rows).toHaveLength(3);

        const eligible = await sql<{ memory_id: string }>`
          SELECT v.memory_id
          FROM vector_top_k('proof_vectors_idx', vector32(${"[1,0]"}), 3) AS nearest
          JOIN proof_vectors AS v ON v.rowid = nearest.id
          JOIN memory_active AS active ON active.memory_id = v.memory_id
          WHERE v.model_id = ${"synthetic-model-v1"}
          ORDER BY vector_distance_cos(v.embedding, vector32(${"[1,0]"})) ASC
        `.execute(second);
        expect(
          eligible.rows.map(
            (row: r<(typeof eligible.rows)[number]>) => row.memory_id,
          ),
        ).toEqual(["memory-current"]);
      } finally {
        if (secondWriter === undefined) await second.destroy();
        else await secondWriter.close();
        if (firstWriter === undefined) await first.destroy();
        else await firstWriter.close();
      }
    }, 60_000);
  },
);
