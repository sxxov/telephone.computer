import { makeTempDir } from "../../../tests/support/tmp.js";
import { afterEach, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { join } from "node:path";
import {
  sql,
  CompiledQuery,
  type KyselyPlugin,
  type PluginTransformQueryArgs,
  type PluginTransformResultArgs,
} from "kysely";

import {
  readOwnerActiveCalendar,
  readOwnerCalendarHistory,
  type CalendarWindow,
} from "../../packages/memory/src/calendar.js";
import { migrateTenant } from "../../packages/storage/src/migrate.js";
import {
  openTenantDatabase,
  TenantWriter,
} from "../../packages/storage/src/tenant.js";

const directories: string[] = [];
const writers: TenantWriter[] = [];
const chat = {
  network: "whatsapp" as const,
  accountId: "account-a",
  conversationId: "chat-a",
};
const connectionId = "connection-a";
const recordedAt = "2026-09-29T00:00:00.000Z";

async function database() {
  const directory = await makeTempDir("telephone-calendar-");
  directories.push(directory);
  const url = `file:${join(directory, "tenant.db")}`;
  const db = await openTenantDatabase(url);
  await migrateTenant(db);
  const writer = new TenantWriter(db);
  writers.push(writer);
  return { db, writer, url };
}

async function seedSource(
  db: r<Awaited<ReturnType<typeof database>>["db"]>,
  id: string,
  current = true,
) {
  await db
    .insertInto("source_refs")
    .values({
      id,
      message_key: `message:${id}`,
      parent_key: `parent:${id}`,
      part_present: 0,
      part_id: null,
      status: "present",
      connection_id: connectionId,
      network: chat.network,
      account_id: chat.accountId,
      realm_id: null,
      conversation_id: chat.conversationId,
      message_id: `message-${id}`,
      revision_id: `revision-${id}`,
      observed_at: recordedAt,
    })
    .execute();
  if (current) {
    await db
      .insertInto("source_heads")
      .values({ message_key: `message:${id}`, current_source_ref_id: id })
      .execute();
    await sql`INSERT INTO source_parent_heads
      (parent_key, status, generation, revision_id, changed_at, original_message_at)
      VALUES (${`parent:${id}`}, 'active', 1, ${`revision-${id}`}, ${recordedAt}, ${recordedAt})`.execute(
      db,
    );
  }
}

interface EntrySeed {
  id: string;
  memoryId?: string;
  sourceId?: string;
  citationCount?: number;
  memoryConnectionId?: string;
  recordedAt?: string;
  connectionId?: string;
  network?: "whatsapp" | "instagram" | "facebook_messenger";
  accountId?: string;
  conversationId?: string;
  realmId?: string | null;
  active?: boolean;
  previousEntryId?: string | null;
  kind: "date" | "instant" | "range" | "cancel";
  fromAt?: string | null;
  toAt?: string | null;
  fromDate?: string | null;
  toDate?: string | null;
  timeZone?: string | null;
  zoneSourceId?: string | null;
  currentSource?: boolean;
}

async function seedEntry(
  db: r<Awaited<ReturnType<typeof database>>["db"]>,
  seed: r<EntrySeed>,
) {
  const memoryId = seed.memoryId ?? `memory-${seed.id}`;
  const sourceId = seed.sourceId ?? `source-${seed.id}`;
  const time = seed.recordedAt ?? recordedAt;
  const sourceIds = [sourceId];
  for (let index = 1; index < (seed.citationCount ?? 1); index++) {
    sourceIds.push(`${sourceId}-${index}`);
  }
  for (const citationId of sourceIds) {
    await seedSource(db, citationId, seed.currentSource ?? true);
  }
  await db
    .insertInto("memory_events")
    .values({
      id: memoryId,
      connection_id:
        seed.memoryConnectionId ?? seed.connectionId ?? connectionId,
      network: seed.network ?? chat.network,
      account_id: seed.accountId ?? chat.accountId,
      realm_id: seed.realmId ?? null,
      conversation_id: seed.conversationId ?? chat.conversationId,
      content: `Synthetic memory ${memoryId}`,
      recorded_at: time,
      source_start_at: time,
      source_end_at: "2026-09-30T00:00:00.000Z",
      extraction_version: "synthetic-v1",
    })
    .execute();
  await db
    .insertInto("memory_citations")
    .values(
      sourceIds.map((citationId) => ({
        memory_id: memoryId,
        source_ref_id: citationId,
      })),
    )
    .execute();
  if (seed.active ?? true) {
    await db
      .insertInto("memory_active")
      .values({ memory_id: memoryId })
      .execute();
  }
  await db
    .insertInto("calendar_entries")
    .values({
      id: seed.id,
      memory_id: memoryId,
      previous_entry_id: seed.previousEntryId ?? null,
      connection_id: seed.connectionId ?? connectionId,
      chat_key: JSON.stringify([
        seed.network ?? chat.network,
        seed.accountId ?? chat.accountId,
        seed.realmId ?? null,
        seed.conversationId ?? chat.conversationId,
      ]),
      recorded_at: time,
      kind: seed.kind,
      from_at: seed.fromAt ?? null,
      to_at: seed.toAt ?? null,
      from_date: seed.fromDate ?? null,
      to_date: seed.toDate ?? null,
      time_zone: seed.timeZone ?? null,
      time_zone_source_ref_id: seed.zoneSourceId ?? null,
    })
    .execute();
  return { memoryId, sourceId };
}

afterEach(async () => {
  for (const writer of writers) await writer.close();
  for (const directory of directories) {
    rmSync(directory, { recursive: true, force: true });
  }
  writers.length = 0;
  directories.length = 0;
});

test("timed and date windows preserve domains, boundaries, and long overlap", async () => {
  const { db } = await database();
  await seedEntry(db, {
    id: "long-range",
    kind: "range",
    fromAt: "2026-01-01T00:00:00.000Z",
    toAt: "2026-10-01T00:00:00.000Z",
    timeZone: "UTC",
    zoneSourceId: "source-long-range",
  });
  await seedEntry(db, {
    id: "at-start",
    kind: "instant",
    fromAt: "2026-06-10T00:00:00.000Z",
    toAt: "2026-06-10T00:00:00.000Z",
    timeZone: "UTC",
    zoneSourceId: "source-at-start",
  });
  await seedEntry(db, {
    id: "at-end",
    kind: "instant",
    fromAt: "2026-06-11T00:00:00.000Z",
    toAt: "2026-06-11T00:00:00.000Z",
    timeZone: "UTC",
    zoneSourceId: "source-at-end",
  });
  await seedEntry(db, {
    id: "ends-at-start",
    kind: "range",
    fromAt: "2026-06-01T00:00:00.000Z",
    toAt: "2026-06-10T00:00:00.000Z",
    timeZone: "UTC",
    zoneSourceId: "source-ends-at-start",
  });
  await seedEntry(db, {
    id: "date-only",
    kind: "date",
    fromDate: "2026-06-10",
    toDate: "2026-06-11",
  });
  const timed: CalendarWindow = {
    kind: "timed",
    fromAt: "2026-06-10T00:00:00.000Z",
    toAt: "2026-06-11T00:00:00.000Z",
  };
  const timedPage = await readOwnerActiveCalendar(
    db,
    connectionId,
    chat,
    timed,
    100,
  );
  expect(timedPage.kind).toBe("page");
  if (timedPage.kind !== "page") throw new Error("Expected calendar page");
  expect(
    timedPage.entries.map(
      (entry: r<(typeof timedPage.entries)[number]>) => entry.id,
    ),
  ).toEqual(["long-range", "at-start"]);
  const datePage = await readOwnerActiveCalendar(
    db,
    connectionId,
    chat,
    { kind: "date", fromDate: "2026-06-10", toDate: "2026-06-11" },
    100,
  );
  expect(datePage.kind).toBe("page");
  if (datePage.kind !== "page") throw new Error("Expected calendar page");
  expect(
    datePage.entries.map(
      (entry: r<(typeof datePage.entries)[number]>) => entry.id,
    ),
  ).toEqual(["date-only"]);
});

test("source-invalid successor hides itself without resurrecting its predecessor", async () => {
  const { db, writer } = await database();
  const first = await seedEntry(db, {
    id: "entry-a",
    kind: "range",
    fromAt: "2026-06-10T00:00:00.000Z",
    toAt: "2026-06-12T00:00:00.000Z",
    timeZone: "UTC",
    zoneSourceId: "source-entry-a",
    active: false,
  });
  const second = await seedEntry(db, {
    id: "entry-b",
    kind: "cancel",
    previousEntryId: "entry-a",
    sourceId: "source-entry-b",
  });
  await db
    .insertInto("memory_supersessions")
    .values({ old_memory_id: first.memoryId, new_memory_id: second.memoryId })
    .execute();
  await writer.invalidateSource(
    second.sourceId,
    "source_edited",
    "2026-09-29T00:01:00.000Z",
  );

  const active = await readOwnerActiveCalendar(
    db,
    connectionId,
    chat,
    {
      kind: "timed",
      fromAt: "2026-06-09T00:00:00.000Z",
      toAt: "2026-06-13T00:00:00.000Z",
    },
    100,
  );
  expect(active.kind).toBe("page");
  if (active.kind !== "page") throw new Error("Expected calendar page");
  expect(active.entries).toEqual([]);

  const history = await readOwnerCalendarHistory(db, connectionId, chat, 100);
  expect(history.kind).toBe("page");
  if (history.kind !== "page") throw new Error("Expected history page");
  expect(
    history.entries.map(
      (entry: r<(typeof history.entries)[number]>) => entry.id,
    ),
  ).toEqual(["entry-b", "entry-a"]);
  expect(history.entries[0]?.status).toMatchObject({
    head: true,
    cancelled: false,
    memorySourceInvalid: true,
    evidenceCurrent: false,
  });
  expect(history.entries[1]?.status).toMatchObject({
    head: false,
    replaced: true,
  });
});

test("256 invalid candidates still advance with an empty continuation page", async () => {
  const { db } = await database();
  for (let index = 0; index < 257; index++) {
    await seedEntry(db, {
      id: `entry-${String(index).padStart(3, "0")}`,
      kind: "date",
      fromDate: "2026-06-10",
      toDate: "2026-06-11",
      active: false,
    });
  }
  const window: CalendarWindow = {
    kind: "date",
    fromDate: "2026-06-01",
    toDate: "2026-07-01",
  };
  const first = await readOwnerActiveCalendar(
    db,
    connectionId,
    chat,
    window,
    100,
  );
  expect(first.kind).toBe("page");
  if (first.kind !== "page") throw new Error("Expected calendar page");
  expect(first.entries).toEqual([]);
  expect(first.coverage).toEqual({
    candidatesExamined: 256,
    moreMayRemain: true,
  });
  expect(first.next?.entryId).toBe("entry-255");
  const second = await readOwnerActiveCalendar(
    db,
    connectionId,
    chat,
    window,
    100,
    first.next,
  );
  expect(second.kind).toBe("page");
  if (second.kind !== "page") throw new Error("Expected calendar page");
  expect(second.entries).toEqual([]);
  expect(second.coverage).toEqual({
    candidatesExamined: 1,
    moreMayRemain: false,
  });
  expect(second.next).toBeNull();
});

test("row-tuple cursors preserve ties and reject changed reader scope", async () => {
  const { db } = await database();
  for (const id of ["a", "b", "c"]) {
    await seedEntry(db, {
      id,
      kind: "date",
      fromDate: "2026-06-10",
      toDate: "2026-06-11",
    });
  }
  const window: CalendarWindow = {
    kind: "date",
    fromDate: "2026-06-01",
    toDate: "2026-07-01",
  };
  const first = await readOwnerActiveCalendar(
    db,
    connectionId,
    chat,
    window,
    1,
  );
  expect(first.kind).toBe("page");
  if (first.kind !== "page") throw new Error("Expected calendar page");
  expect(
    first.entries.map((entry: r<(typeof first.entries)[number]>) => entry.id),
  ).toEqual(["a"]);
  expect(first.next?.entryId).toBe("a");
  await expect(
    readOwnerActiveCalendar(
      db,
      connectionId,
      chat,
      { ...window, toDate: "2026-08-01" },
      1,
      first.next,
    ),
  ).rejects.toThrow("Calendar cursor scope mismatch");
  const second = await readOwnerActiveCalendar(
    db,
    connectionId,
    chat,
    window,
    1,
    first.next,
  );
  expect(second.kind).toBe("page");
  if (second.kind !== "page") throw new Error("Expected calendar page");
  expect(
    second.entries.map((entry: r<(typeof second.entries)[number]>) => entry.id),
  ).toEqual(["b"]);
});

test("tied opaque IDs follow SQLite UTF-8 tuple order across pages", async () => {
  const { db } = await database();
  const ids = ["\uE000", "\u{10000}"];
  for (const id of ids) {
    await seedEntry(db, {
      id,
      kind: "instant",
      fromAt: "2026-06-15T00:00:00.000Z",
      toAt: "2026-06-15T00:00:00.000Z",
      recordedAt,
      timeZone: "UTC",
      zoneSourceId: `source-${id}`,
    });
  }
  const window: CalendarWindow = {
    kind: "timed",
    fromAt: "2026-06-15T00:00:00.000Z",
    toAt: "2026-06-16T00:00:00.000Z",
  };
  const activeIds: string[] = [];
  let activeCursor = null;
  do {
    const page = await readOwnerActiveCalendar(
      db,
      connectionId,
      chat,
      window,
      1,
      activeCursor,
    );
    if (page.kind !== "page") throw new Error("Expected active page");
    activeIds.push(
      ...page.entries.map(
        (entry: r<(typeof page.entries)[number]>) => entry.id,
      ),
    );
    activeCursor = page.next;
  } while (activeCursor !== null);
  expect(activeIds).toEqual(ids);

  const historyIds: string[] = [];
  let historyCursor = null;
  do {
    const page = await readOwnerCalendarHistory(
      db,
      connectionId,
      chat,
      1,
      historyCursor,
    );
    if (page.kind !== "page") throw new Error("Expected history page");
    historyIds.push(
      ...page.entries.map(
        (entry: r<(typeof page.entries)[number]>) => entry.id,
      ),
    );
    historyCursor = page.next;
  } while (historyCursor !== null);
  expect(historyIds).toEqual([...ids].reverse());
});

test("active reader snapshots caller-owned chat and window before querying", async () => {
  const { db } = await database();
  await seedEntry(db, {
    id: "snapshot-input",
    kind: "instant",
    fromAt: "2026-06-15T00:00:00.000Z",
    toAt: "2026-06-15T00:00:00.000Z",
    recordedAt,
    timeZone: "UTC",
    zoneSourceId: "source-snapshot-input",
  });
  const inputChat = { ...chat };
  const inputWindow: CalendarWindow = {
    kind: "timed",
    fromAt: "2026-06-15T00:00:00.000Z",
    toAt: "2026-06-16T00:00:00.000Z",
  };
  const result = readOwnerActiveCalendar(
    db,
    connectionId,
    inputChat,
    inputWindow,
    10,
  );
  inputChat.accountId = "mutated-account";
  inputWindow.fromAt = "2027-06-15T00:00:00.000Z";
  const page = await result;
  if (page.kind !== "page") throw new Error("Expected active page");
  expect(
    page.entries.map((entry: r<(typeof page.entries)[number]>) => entry.id),
  ).toEqual(["snapshot-input"]);
});

test("active page stays consistent while a concurrent invalidation is blocked", async () => {
  const { db, url } = await database();
  await seedEntry(db, {
    id: "snapshot-evidence",
    kind: "date",
    fromDate: "2026-06-15",
    toDate: "2026-06-16",
    recordedAt,
  });
  const concurrentDb = await openTenantDatabase(url);
  const concurrentWriter = new TenantWriter(concurrentDb);
  writers.push(concurrentWriter);
  let candidateResult = false;
  const invalidationAttempt: {
    state: "pending" | "busy" | "succeeded";
  } = { state: "pending" };
  const plugin: KyselyPlugin = {
    transformQuery(args: re<PluginTransformQueryArgs>) {
      const query = db.getExecutor().compileQuery(args.node, args.queryId);
      candidateResult = query.sql.includes("WITH candidate_entries AS");
      return args.node;
    },
    async transformResult(args: re<PluginTransformResultArgs>) {
      if (candidateResult && invalidationAttempt.state === "pending") {
        candidateResult = false;
        try {
          await concurrentDb
            .updateTable("source_parent_heads")
            .set({ status: "deleted" })
            .where("parent_key", "=", "parent:source-snapshot-evidence")
            .execute();
          invalidationAttempt.state = "succeeded";
        } catch (error) {
          if (error instanceof Error && error.message.includes("SQLITE_BUSY")) {
            invalidationAttempt.state = "busy";
          } else {
            throw error;
          }
        }
      }
      return args.result;
    },
  };
  const window: CalendarWindow = {
    kind: "date",
    fromDate: "2026-06-01",
    toDate: "2026-07-01",
  };
  const page = await readOwnerActiveCalendar(
    db.withPlugin(plugin),
    connectionId,
    chat,
    window,
    10,
  );
  expect(invalidationAttempt.state).toBe("busy");
  if (page.kind !== "page") throw new Error("Expected active page");
  expect(
    page.entries.map((entry: r<(typeof page.entries)[number]>) => entry.id),
  ).toEqual(["snapshot-evidence"]);

  await db
    .updateTable("source_parent_heads")
    .set({ status: "deleted" })
    .where("parent_key", "=", "parent:source-snapshot-evidence")
    .execute();
  const refreshed = await readOwnerActiveCalendar(
    db,
    connectionId,
    chat,
    window,
    10,
  );
  if (refreshed.kind !== "page") throw new Error("Expected active page");
  expect(refreshed.entries).toHaveLength(0);
});

test("citation budget stops before an eligible entry and retries it next page", async () => {
  const { db } = await database();
  for (let index = 0; index < 6; index++) {
    await seedEntry(db, {
      id: `citations-${index}`,
      kind: "date",
      fromDate: "2026-06-10",
      toDate: "2026-06-11",
      citationCount: 100,
    });
  }
  const window: CalendarWindow = {
    kind: "date",
    fromDate: "2026-06-01",
    toDate: "2026-07-01",
  };
  const first = await readOwnerActiveCalendar(
    db,
    connectionId,
    chat,
    window,
    10,
  );
  expect(first.kind).toBe("page");
  if (first.kind !== "page") throw new Error("Expected calendar page");
  expect(first.entries).toHaveLength(5);
  expect(
    first.entries.reduce(
      (total, entry: r<(typeof first.entries)[number]>) =>
        total + entry.citations.length,
      0,
    ),
  ).toBe(500);
  expect(first.next?.entryId).toBe("citations-4");
  const second = await readOwnerActiveCalendar(
    db,
    connectionId,
    chat,
    window,
    10,
    first.next,
  );
  expect(second.kind).toBe("page");
  if (second.kind !== "page") throw new Error("Expected calendar page");
  expect(
    second.entries.map((entry: r<(typeof second.entries)[number]>) => entry.id),
  ).toEqual(["citations-5"]);
});

test("history uses descending tuple cursors and checks copied scope", async () => {
  const { db } = await database();
  for (const id of ["a", "b", "c"]) {
    await seedEntry(db, {
      id,
      kind: "date",
      fromDate: "2026-06-10",
      toDate: "2026-06-11",
    });
  }
  await seedEntry(db, {
    id: "scope-mismatch",
    kind: "date",
    fromDate: "2026-06-10",
    toDate: "2026-06-11",
    memoryConnectionId: "connection-b",
  });
  const first = await readOwnerCalendarHistory(db, connectionId, chat, 1);
  expect(first.kind).toBe("page");
  if (first.kind !== "page") throw new Error("Expected history page");
  expect(
    first.entries.map((entry: r<(typeof first.entries)[number]>) => entry.id),
  ).toEqual(["c"]);
  expect(first.next?.entryId).toBe("c");
  const second = await readOwnerCalendarHistory(
    db,
    connectionId,
    chat,
    1,
    first.next,
  );
  expect(second.kind).toBe("page");
  if (second.kind !== "page") throw new Error("Expected history page");
  expect(
    second.entries.map((entry: r<(typeof second.entries)[number]>) => entry.id),
  ).toEqual(["b"]);
  await expect(
    readOwnerCalendarHistory(db, "connection-b", chat, 1, first.next),
  ).rejects.toThrow("Calendar cursor scope mismatch");
});

test("an individually oversized UTF-8 entry is explicit and does not advance", async () => {
  const { db } = await database();
  await seedEntry(db, {
    id: "🗓️".repeat(70_000),
    kind: "date",
    fromDate: "2026-06-10",
    toDate: "2026-06-11",
  });
  const page = await readOwnerActiveCalendar(
    db,
    connectionId,
    chat,
    { kind: "date", fromDate: "2026-06-01", toDate: "2026-07-01" },
    100,
  );
  expect(page.kind).toBe("oversize");
  if (page.kind !== "oversize") throw new Error("Expected oversize result");
  expect(page.next).toBeNull();
  expect(page.coverage.moreMayRemain).toBe(true);
});

test("indexed scans use tuple seeks and avoid temporary sorting", async () => {
  const { db } = await database();
  const captured: { sql: string; parameters: readonly unknown[] }[] = [];
  const plugin: KyselyPlugin = {
    transformQuery(args: re<PluginTransformQueryArgs>) {
      const query = db.getExecutor().compileQuery(args.node, args.queryId);
      if (query.sql.includes("WITH candidate_entries AS")) {
        captured.push({ sql: query.sql, parameters: query.parameters });
      }
      return args.node;
    },
    async transformResult(args: re<PluginTransformResultArgs>) {
      return args.result;
    },
  };
  const instrumented = db.withPlugin(plugin);
  const dateWindow: CalendarWindow = {
    kind: "date",
    fromDate: "2026-06-01",
    toDate: "2026-07-01",
  };
  const timedWindow: CalendarWindow = {
    kind: "timed",
    fromAt: "2026-06-01T00:00:00.000Z",
    toAt: "2026-07-01T00:00:00.000Z",
  };
  await readOwnerActiveCalendar(
    instrumented,
    connectionId,
    chat,
    timedWindow,
    1,
  );
  await readOwnerActiveCalendar(
    instrumented,
    connectionId,
    chat,
    timedWindow,
    1,
    {
      connectionId,
      chatKey: JSON.stringify([
        chat.network,
        chat.accountId,
        null,
        chat.conversationId,
      ]),
      window: timedWindow,
      start: "2026-06-15T00:00:00.000Z",
      entryId: "entry-a",
    },
  );
  await readOwnerActiveCalendar(
    instrumented,
    connectionId,
    chat,
    dateWindow,
    1,
  );
  await readOwnerActiveCalendar(
    instrumented,
    connectionId,
    chat,
    dateWindow,
    1,
    {
      connectionId,
      chatKey: JSON.stringify([
        chat.network,
        chat.accountId,
        null,
        chat.conversationId,
      ]),
      window: dateWindow,
      start: "2026-06-15",
      entryId: "entry-a",
    },
  );
  await readOwnerCalendarHistory(instrumented, connectionId, chat, 1);
  await readOwnerCalendarHistory(instrumented, connectionId, chat, 1, {
    connectionId,
    chatKey: JSON.stringify([
      chat.network,
      chat.accountId,
      null,
      chat.conversationId,
    ]),
    recordedAt: "2026-06-15T00:00:00.000Z",
    entryId: "entry-a",
  });
  expect(captured).toHaveLength(6);
  const plans = await Promise.all(
    captured.map(async (query: r<(typeof captured)[number]>) => {
      const explained = await db.executeQuery(
        CompiledQuery.raw(`EXPLAIN QUERY PLAN ${query.sql}`, [
          ...query.parameters,
        ]),
      );
      return JSON.stringify(explained.rows);
    }),
  );
  expect(plans[0]).toContain("calendar_entries_timed_window");
  expect(plans[1]).toContain("calendar_entries_timed_window");
  expect(plans[1]).toContain("(from_at,id)>(?,?)");
  expect(plans[2]).toContain("calendar_entries_date_window");
  expect(plans[3]).toContain("calendar_entries_date_window");
  expect(plans[3]).toContain("(from_date,id)>(?,?)");
  expect(plans[4]).toContain("calendar_entries_history");
  expect(plans[5]).toContain("calendar_entries_history");
  expect(plans[5]).toContain("(recorded_at,id)<(?,?)");
  for (const plan of plans) expect(plan).not.toContain("USE TEMP B-TREE");
});

test("complete UTF-8 page budget retries an eligible entry without skipping it", async () => {
  const { db } = await database();
  const ids = ["byte-a", "byte-b", "byte-c", "byte-d", "byte-e"];
  for (const id of ids) {
    await seedEntry(db, {
      id,
      kind: "date",
      fromDate: "2026-06-15",
      toDate: "2026-06-16",
      sourceId: `${id}-${'漢"\\'.repeat(78)}`,
      citationCount: 100,
    });
  }
  const window: CalendarWindow = {
    kind: "date",
    fromDate: "2026-06-01",
    toDate: "2026-07-01",
  };
  const active = await readOwnerActiveCalendar(
    db,
    connectionId,
    chat,
    window,
    100,
  );
  if (active.kind !== "page" || active.next === null)
    throw new Error("Expected bounded active continuation");
  expect(
    active.entries.map((entry: r<(typeof active.entries)[number]>) => entry.id),
  ).toEqual(ids.slice(0, 4));
  expect(
    new TextEncoder().encode(JSON.stringify(active)).byteLength,
  ).toBeLessThanOrEqual(256 * 1024);
  const activeTail = await readOwnerActiveCalendar(
    db,
    connectionId,
    chat,
    window,
    100,
    active.next,
  );
  if (activeTail.kind !== "page") throw new Error("Expected active tail");
  expect(
    activeTail.entries.map(
      (entry: r<(typeof activeTail.entries)[number]>) => entry.id,
    ),
  ).toEqual(["byte-e"]);
  expect(activeTail.next).toBeNull();

  const history = await readOwnerCalendarHistory(db, connectionId, chat, 100);
  if (history.kind !== "page" || history.next === null)
    throw new Error("Expected bounded history continuation");
  expect(
    history.entries.map(
      (entry: r<(typeof history.entries)[number]>) => entry.id,
    ),
  ).toEqual([...ids].reverse().slice(0, 4));
  expect(
    new TextEncoder().encode(JSON.stringify(history)).byteLength,
  ).toBeLessThanOrEqual(256 * 1024);
  const historyTail = await readOwnerCalendarHistory(
    db,
    connectionId,
    chat,
    100,
    history.next,
  );
  if (historyTail.kind !== "page") throw new Error("Expected history tail");
  expect(
    historyTail.entries.map(
      (entry: r<(typeof historyTail.entries)[number]>) => entry.id,
    ),
  ).toEqual(["byte-a"]);
  expect(historyTail.next).toBeNull();
});
