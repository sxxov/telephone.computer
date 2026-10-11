import type { TenantSchema } from "@server/common/tenant-db/schema";
import { expect, test } from "bun:test";
import { sql, type Insertable } from "kysely";
import { makeTenantDb } from "../../../support/tenant-db-fixture";
import {
  calendarRow,
  memoryRow,
  seedTenantHistory,
  sourceRow,
  tenantBatch,
} from "../../../support/tenant-db-rows";

test("a matching fence commits memory, calendar and processing receipt atomically", async () => {
  const fixture = await makeTenantDb();
  try {
    await fixture.write((db) =>
      db
        .insertInto("write_fences")
        .values({ chat_key: "chat-1", generation: 7 })
        .execute(),
    );
    await fixture.write((db, client) =>
      tenantBatch(client, [
        db
          .insertInto("commit_guard")
          .values({ chat_key: "chat-1", expected_generation: 7 })
          .compile(),
        db.insertInto("source_messages").values(sourceRow()).compile(),
        db.insertInto("memories").values(memoryRow()).compile(),
        db
          .insertInto("memory_citations")
          .values({ memory_id: "memory-1", source_ref_id: "source-1" })
          .compile(),
        db.insertInto("calendar_entries").values(calendarRow()).compile(),
        db
          .insertInto("processing_receipts")
          .values({
            extraction_key: "extract-1",
            result_digest: "a".repeat(64),
            committed_at: 1000,
          })
          .compile(),
        db
          .deleteFrom("commit_guard")
          .where("chat_key", "=", "chat-1")
          .compile(),
      ]),
    );
    expect(
      await fixture.read((db) =>
        db.selectFrom("memories").select("id").execute(),
      ),
    ).toEqual([{ id: "memory-1" }]);
    expect(
      await fixture.read((db) =>
        db.selectFrom("calendar_entries").select("id").execute(),
      ),
    ).toEqual([{ id: "calendar-1" }]);
    expect(
      await fixture.read((db) =>
        db.selectFrom("processing_receipts").select("extraction_key").execute(),
      ),
    ).toEqual([{ extraction_key: "extract-1" }]);
    expect(
      await fixture.read((db) =>
        db.selectFrom("commit_guard").selectAll().execute(),
      ),
    ).toEqual([]);
  } finally {
    await fixture.cleanup();
  }
});

const instant = {
  kind: "instant",
  from_at: "2026-10-12T01:00:00Z",
  to_at: "2026-10-12T01:00:00Z",
  from_date: null,
  to_date: null,
  time_zone: "Asia/Kuala_Lumpur",
  time_zone_source_ref_id: "source-1",
} as const;
const invalidCalendarCases: readonly [
  string,
  Partial<Insertable<TenantSchema["calendar_entries"]>>,
][] = [
  ["date requires both endpoints", { to_date: null }],
  ["date endpoints are ordered", { to_date: "2026-10-11" }],
  [
    "date cannot invent a midnight timestamp",
    { from_at: "2026-10-12T00:00:00Z" },
  ],
  ["date cannot carry a timezone", { time_zone: "UTC" }],
  [
    "date cannot carry timezone evidence",
    { time_zone_source_ref_id: "source-1" },
  ],
  [
    "instant endpoints must agree",
    { ...instant, to_at: "2026-10-12T02:00:00Z" },
  ],
  ["instant requires timezone", { ...instant, time_zone: null }],
  [
    "instant requires timezone evidence",
    { ...instant, time_zone_source_ref_id: null },
  ],
  [
    "instant cannot carry date endpoints",
    { ...instant, from_date: "2026-10-12" },
  ],
  ["range endpoints must increase", { ...instant, kind: "range" }],
  ["range requires both endpoints", { ...instant, kind: "range", to_at: null }],
  [
    "cancel requires a predecessor",
    { kind: "cancel", from_date: null, to_date: null },
  ],
  ["entry cannot replace itself", { previous_entry_id: "calendar-1" }],
  ["memory reference must exist", { memory_id: "absent" }],
  ["predecessor reference must exist", { previous_entry_id: "absent" }],
  [
    "timezone evidence must cite this memory",
    { ...instant, time_zone_source_ref_id: "source-uncited" },
  ],
];

test.each(invalidCalendarCases)(
  "calendar rejects %s",
  async (_name, changes) => {
    const fixture = await makeTenantDb();
    try {
      await fixture.write((db, client) => seedTenantHistory(db, client));
      await fixture.write((db) =>
        db
          .insertInto("source_messages")
          .values(sourceRow("source-uncited"))
          .execute(),
      );
      await expect(
        fixture.write((db) =>
          db
            .insertInto("calendar_entries")
            .values(calendarRow(changes))
            .execute(),
        ),
      ).rejects.toThrow();
      expect(
        await fixture.read((db) =>
          db.selectFrom("calendar_entries").selectAll().execute(),
        ),
      ).toEqual([]);
    } finally {
      await fixture.cleanup();
    }
  },
);

test("calendar preserves date, instant, range and cancellation history", async () => {
  const fixture = await makeTenantDb();
  try {
    await fixture.write((db, client) => seedTenantHistory(db, client));
    await fixture.write((db, client) =>
      tenantBatch(client, [
        db
          .insertInto("calendar_entries")
          .values([
            calendarRow(),
            calendarRow({ id: "instant-1", ...instant }),
            calendarRow({
              id: "range-1",
              ...instant,
              kind: "range",
              to_at: "2026-10-12T02:00:00Z",
            }),
          ])
          .compile(),
        db
          .insertInto("calendar_entries")
          .values(
            calendarRow({
              id: "cancel-1",
              kind: "cancel",
              previous_entry_id: "calendar-1",
              from_date: null,
              to_date: null,
            }),
          )
          .compile(),
      ]),
    );
    expect(
      await fixture.read((db) =>
        db
          .selectFrom("calendar_entries")
          .select(["id", "kind", "from_date", "from_at", "previous_entry_id"])
          .orderBy("id")
          .execute(),
      ),
    ).toEqual([
      {
        id: "calendar-1",
        kind: "date",
        from_date: "2026-10-12",
        from_at: null,
        previous_entry_id: null,
      },
      {
        id: "cancel-1",
        kind: "cancel",
        from_date: null,
        from_at: null,
        previous_entry_id: "calendar-1",
      },
      {
        id: "instant-1",
        kind: "instant",
        from_date: null,
        from_at: "2026-10-12T01:00:00Z",
        previous_entry_id: null,
      },
      {
        id: "range-1",
        kind: "range",
        from_date: null,
        from_at: "2026-10-12T01:00:00Z",
        previous_entry_id: null,
      },
    ]);
    await expect(
      fixture.write((db) =>
        db
          .insertInto("calendar_entries")
          .values(
            calendarRow({
              id: "cancel-2",
              kind: "cancel",
              previous_entry_id: "calendar-1",
              from_date: null,
              to_date: null,
            }),
          )
          .execute(),
      ),
    ).rejects.toThrow();
  } finally {
    await fixture.cleanup();
  }
});

test("immutable memory and calendar history reject updates while projections remain writable", async () => {
  const fixture = await makeTenantDb();
  try {
    await fixture.write((db, client) => seedTenantHistory(db, client));
    await fixture.write((db, client) =>
      tenantBatch(client, [
        db.insertInto("calendar_entries").values(calendarRow()).compile(),
        db
          .insertInto("memory_supersessions")
          .values({ old_memory_id: "memory-1", new_memory_id: "memory-2" })
          .compile(),
        db
          .insertInto("memory_invalidations")
          .values({
            id: "invalidation-1",
            memory_id: "memory-1",
            source_ref_id: "source-1",
            reason: "source_deleted",
            invalidated_at: 1000,
          })
          .compile(),
      ]),
    );
    for (const [table, column] of [
      ["memories", "content"],
      ["memory_citations", "source_ref_id"],
      ["memory_supersessions", "new_memory_id"],
      ["memory_invalidations", "reason"],
      ["calendar_entries", "recorded_at"],
    ] as const) {
      await expect(
        fixture.write((db) =>
          sql.raw(`UPDATE ${table} SET ${column} = ${column}`).execute(db),
        ),
      ).rejects.toThrow();
    }
    await fixture.write((db) =>
      db
        .insertInto("memory_active")
        .values({ memory_id: "memory-2" })
        .execute(),
    );
    await fixture.write((db) =>
      db
        .deleteFrom("memory_active")
        .where("memory_id", "=", "memory-2")
        .execute(),
    );
    expect(
      await fixture.read((db) =>
        db.selectFrom("memories").select("id").execute(),
      ),
    ).toHaveLength(2);
    expect(
      await fixture.read((db) =>
        db.selectFrom("memory_active").selectAll().execute(),
      ),
    ).toEqual([]);
    await expect(
      fixture.write((db) =>
        db
          .insertInto("memory_supersessions")
          .values({ old_memory_id: "memory-2", new_memory_id: "memory-2" })
          .execute(),
      ),
    ).rejects.toThrow();
    await expect(
      fixture.write((db) =>
        db
          .insertInto("memories")
          .values({
            ...memoryRow("bad-interval"),
            source_end_at: "2026-10-10T00:00:00Z",
          })
          .execute(),
      ),
    ).rejects.toThrow();
  } finally {
    await fixture.cleanup();
  }
});

test.each(["wrong", "missing", "later_failure"] as const)(
  "commit guard and batch rollback reject %s without residue",
  async (failure) => {
    const fixture = await makeTenantDb();
    try {
      if (failure !== "missing")
        await fixture.write((db) =>
          db
            .insertInto("write_fences")
            .values({ chat_key: "chat-1", generation: 7 })
            .execute(),
        );
      await expect(
        fixture.write((db, client) =>
          tenantBatch(client, [
            db
              .insertInto("commit_guard")
              .values({
                chat_key: "chat-1",
                expected_generation: failure === "wrong" ? 6 : 7,
              })
              .compile(),
            db.insertInto("source_messages").values(sourceRow()).compile(),
            db.insertInto("memories").values(memoryRow()).compile(),
            db
              .insertInto("memory_citations")
              .values({ memory_id: "memory-1", source_ref_id: "source-1" })
              .compile(),
            db.insertInto("calendar_entries").values(calendarRow()).compile(),
            db
              .insertInto("processing_receipts")
              .values({
                extraction_key: "extract-1",
                result_digest: "a".repeat(64),
                committed_at: 1000,
              })
              .compile(),
            ...(failure === "later_failure"
              ? [
                  db
                    .insertInto("calendar_entries")
                    .values(calendarRow({ id: "bad-date", to_date: null }))
                    .compile(),
                ]
              : []),
            db
              .deleteFrom("commit_guard")
              .where("chat_key", "=", "chat-1")
              .compile(),
          ]),
        ),
      ).rejects.toThrow();
      const rows = await fixture.read((db) =>
        sql<{ count: number }>`SELECT
      (SELECT COUNT(*) FROM source_messages) + (SELECT COUNT(*) FROM memories)
      + (SELECT COUNT(*) FROM memory_citations) + (SELECT COUNT(*) FROM calendar_entries)
      + (SELECT COUNT(*) FROM processing_receipts) + (SELECT COUNT(*) FROM commit_guard) AS count`.execute(
          db,
        ),
      );
      expect(rows.rows).toEqual([{ count: 0 }]);
    } finally {
      await fixture.cleanup();
    }
  },
);
