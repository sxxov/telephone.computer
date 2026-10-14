import { MAX_COMMIT_SOURCE_MESSAGES } from "@common/contracts/limits";
import { EMBEDDING_DIMS } from "@server/common/llm/tasks";
import { planCommit } from "@server/common/memory/commit-plan";
import { TENANT_STATEMENT_MAX_PARAMETERS } from "@server/common/tenant-db/limits";
import { expect, test } from "bun:test";
import {
  commitRequest,
  fakeExtraction,
  windowSources,
} from "../../../support/commit-results";

const window = {
  chatKey: "c".repeat(64),
  fromSeq: 1,
  throughSeq: 4,
  messageCount: 4,
  digest: "d".repeat(64),
};
const lease = { leaseGeneration: 3, fenceGeneration: 7 };

function plan(extra: r<Partial<ReturnType<typeof fakeExtraction>>> = {}) {
  let next = 0;
  return planCommit({
    chatKey: window.chatKey,
    results: commitRequest(window, lease, {
      ...fakeExtraction(window, windowSources(window), "plan"),
      ...extra,
    }),
    now: 5000,
    newId: () => `id-${++next}`,
  });
}

function table(sql: string): string {
  return /^(?:INSERT INTO|DELETE FROM) (\w+)/.exec(sql.trim())?.[1] ?? sql;
}

test("the batch opens with the guard at the claimed fence and the receipt, and ends removing the guard", () => {
  const { statements } = plan();
  expect(statements[0]).toEqual({
    sql: "INSERT INTO commit_guard (chat_key, expected_generation) VALUES (?, ?)",
    args: [window.chatKey, 7],
  });
  expect(table(statements[1]!.sql)).toBe("processing_receipts");
  expect(statements.at(-1)).toEqual({
    sql: "DELETE FROM commit_guard WHERE chat_key = ?",
    args: [window.chatKey],
  });
  expect(statements.map((statement) => table(statement.sql))).toEqual([
    "commit_guard",
    "processing_receipts",
    "source_messages",
    "memories",
    "memory_active",
    // Each memory's full-text row, in the same batch (C105).
    "memory_fts_rows",
    "memory_vectors",
    "memory_citations",
    "calendar_entries",
    "commit_guard",
  ]);
});

test("outbox rows follow every other row, and only supersessions and invalidations write them", () => {
  expect(plan().writesOutbox).toBe(false);
  const linked = plan({
    supersessions: [{ memory: 0, supersedesMemoryId: "old-memory" }],
    invalidations: [
      { sourceMessageId: "m-9", revision: "original", reason: "source_edited" },
    ],
  });
  expect(linked.writesOutbox).toBe(true);
  const tables = linked.statements.map((statement) => table(statement.sql));
  const firstOutbox = tables.indexOf("outbox");
  expect(tables.slice(firstOutbox, -1)).toEqual(["outbox", "outbox"]);
  expect(tables.slice(0, firstOutbox)).not.toContain("outbox");
  expect(tables).toContain("memory_supersessions");
  expect(tables).toContain("memory_invalidations");
});

test("each new memory's vector is written after it, under its id, as the F32_BLOB bytes the commit carries", () => {
  const { statements, memoryIds } = plan();
  const vectors = statements.filter(
    (statement) => table(statement.sql) === "memory_vectors",
  );
  expect(vectors).toHaveLength(1);
  const args = vectors[0]!.args;
  expect(args).toHaveLength(memoryIds.length * 4);
  for (const [index, memoryId] of memoryIds.entries()) {
    const [id, model, dims, embedding] = args.slice(index * 4, index * 4 + 4);
    expect([id, model, dims]).toEqual([
      memoryId,
      "text-embedding-3-small",
      EMBEDDING_DIMS,
    ]);
    expect(embedding).toBeInstanceOf(Uint8Array);
    expect((embedding as Uint8Array).byteLength).toBe(EMBEDDING_DIMS * 4);
  }
});

test("new rows take the injected ids, so the plan stays pure", () => {
  const first = plan();
  expect(first.memoryIds[0]).toBe("id-1");
  expect(plan()).toEqual(first);
});

test("a window's largest source list is split into statements of bounded size", () => {
  const large = {
    ...window,
    throughSeq: MAX_COMMIT_SOURCE_MESSAGES,
    messageCount: MAX_COMMIT_SOURCE_MESSAGES,
  };
  const sources = windowSources(large);
  const { statements } = planCommit({
    chatKey: large.chatKey,
    results: commitRequest(
      large,
      lease,
      fakeExtraction(large, sources, "large"),
      sources,
    ),
    now: 5000,
    newId: () => "id",
  });
  const inserts = statements.filter(
    (statement) => table(statement.sql) === "source_messages",
  );
  expect(inserts.length).toBeGreaterThan(1);
  for (const statement of statements)
    expect(statement.args.length).toBeLessThanOrEqual(
      TENANT_STATEMENT_MAX_PARAMETERS,
    );
  expect(
    inserts.reduce((count, statement) => count + statement.args.length, 0),
  ).toBe(MAX_COMMIT_SOURCE_MESSAGES * 8);
});
