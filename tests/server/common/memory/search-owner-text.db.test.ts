import {
  searchOwnerMemories,
  type OwnerSearchPolicy,
} from "@server/common/memory/search-owner";
import { vectorBytes } from "@server/common/memory/vectors";
import { tenantMigrations } from "@server/common/tenant-db/migrate";
import { insertMemoryVectors } from "@server/common/tenant-db/queries/memory-index";
import {
  insertMemories,
  insertSupersessions,
  type MemoryRow,
} from "@server/common/tenant-db/queries/memories";
import { runTenantBatch } from "@server/common/tenant-db/queries/statements";
import type { TenantSchema } from "@server/common/tenant-db/schema";
import type { InValue } from "@libsql/client";
import { expect, test } from "bun:test";
import { Kysely, type CompiledQuery } from "kysely";
import { LibsqlDialect } from "kysely-libsql";
import { syntheticVector } from "../../../support/embedder-fake";
import { syntheticMemories } from "../../../support/memory-seed";
import { EMBEDDING_MODEL } from "../../../support/owner-memories";
import { readSearchTokenization } from "../../../support/search-tokenization";
import { makeTenantDb } from "../../../support/tenant-db-fixture";

const DIMS = 8;
const CHAT_A = "a".repeat(64);
const CHAT_B = "b".repeat(64);
// Each ranking's top k × 100 covers chat A whole, so every text match is in both rankings.
const POLICY: OwnerSearchPolicy = { exactMaxRows: 10_000, overfetch: 100 };

/** Chat A's memories: English, Malay and Chinese, then filler no query matches. */
const SPOKEN = [
  "Meeting at the KAFE tomorrow",
  "Jumpa di kafé esok pagi",
  "你好",
  "好的明天meeting",
  "明天见",
  "明天 天见",
  "我们明天见面吧",
  "Selamat pagi 早安",
];
const FILLER = Array.from(
  { length: 32 },
  (_, index) => `Groceries list number ${index}`,
);
/** Chat B: 300 memories every query matches, which a chat A search never reads. */
const NOISE = "Jumpa di kafé, meeting 你好 早安 明天见面";

function rowsOf(prefix: string, chatKey: string, texts: readonly string[]) {
  return syntheticMemories(prefix, texts.length, chatKey).map((row, index) => ({
    ...row,
    content: texts[index]!,
  }));
}

const chatA = rowsOf("a", CHAT_A, [...SPOKEN, ...FILLER]);
const chatB = rowsOf("b", CHAT_B, new Array<string>(300).fill(NOISE));

/** Memories with vectors of their text, as commits write them. */
async function seeded(rows: readonly r<MemoryRow>[]) {
  const tenant = await makeTenantDb(tenantMigrations(DIMS));
  await tenant.write((_db, client) =>
    runTenantBatch(client, [
      ...insertMemories(rows),
      ...insertMemoryVectors(
        rows.map((row) => ({
          memoryId: row.id,
          model: EMBEDDING_MODEL,
          dims: DIMS,
          embedding: vectorBytes(
            Float32Array.from(syntheticVector(row.content, DIMS)),
          ),
        })),
      ),
    ]),
  );
  return tenant;
}

const searchOf = (text: string, k: number, chatKeys = [CHAT_A]) => ({
  chatKeys,
  vector: vectorBytes(Float32Array.from(syntheticVector(text, DIMS))),
  model: EMBEDDING_MODEL,
  k,
  text,
});

const idsOf = (indexes: readonly number[]) =>
  indexes.map((index) => chatA[index]!.id).sort();

// Each query, the chat A memories it must find, and how many chat A index rows match before the exact check.
const QUERIES = [
  ["English prefix", "meet", [0, 3], 2],
  ["Malay without the diacritic", "kafe", [0, 1], 2],
  ["Malay with the diacritic", "Kafé", [0, 1], 2],
  ["two Malay words", "esok pagi", [1], 1],
  ["one Chinese character", "好", [2, 3], 2],
  ["two Chinese characters", "你好", [2], 1],
  ["three Chinese characters", "明天见", [4, 6], 3],
  ["four Chinese characters", "明天见面", [6], 1],
  ["Chinese then English", "明天meeting", [3], 1],
] as const;

test("English, Malay and Chinese queries of 1, 2 and 3+ characters find their memories, reading only the chat's index rows", async () => {
  const tenant = await seeded([...chatA, ...chatB]);
  try {
    for (const [name, text, expected, textMatches] of QUERIES) {
      const found = await tenant.read((db) =>
        searchOwnerMemories(db, searchOf(text, expected.length), POLICY),
      );
      // Text matches outrank every memory found by the vector alone.
      expect({ name, ids: found.hits.map((hit) => hit.id).sort() }).toEqual({
        name,
        ids: idsOf(expected),
      });
      // The row counter: chat B's 300 matching rows never reach the statement.
      expect({ name, coverage: found.coverage }).toEqual({
        name,
        coverage: { method: "exact", candidates: chatA.length, textMatches },
      });
    }
  } finally {
    await tenant.cleanup();
  }
});

test("the shared C105 search vectors pass through the memory search", async () => {
  const fixture = await readSearchTokenization();
  for (const item of fixture.search) {
    // Without vectors the ranking is the text matches alone.
    const tenant = await makeTenantDb(tenantMigrations(DIMS));
    try {
      const rows = rowsOf("doc", CHAT_A, item.documents);
      await tenant.write((_db, client) =>
        runTenantBatch(client, insertMemories(rows)),
      );
      for (const query of item.queries) {
        const found = await tenant.read((db) =>
          searchOwnerMemories(db, searchOf(query.query, rows.length), POLICY),
        );
        const indexes = found.hits
          .map((hit) => rows.findIndex((row) => row.id === hit.id))
          .sort((a, b) => a - b);
        expect({ query: query.query, indexes }).toEqual({
          query: query.query,
          indexes: query.matches,
        });
      }
    } finally {
      await tenant.cleanup();
    }
  }
});

test("a superseded memory is no longer found by its text; its replacement is", async () => {
  const replacement = rowsOf("z", CHAT_A, ["明天见 at the new kafé"])[0]!;
  const tenant = await seeded([...chatA, replacement]);
  try {
    await tenant.write((_db, client) =>
      runTenantBatch(
        client,
        insertSupersessions([
          { oldMemoryId: chatA[4]!.id, newMemoryId: replacement.id },
        ]),
      ),
    );
    const found = await tenant.read((db) =>
      searchOwnerMemories(db, searchOf("明天见", 2), POLICY),
    );
    expect(found.hits.map((hit) => hit.id).sort()).toEqual(
      [chatA[6]!.id, replacement.id].sort(),
    );
    // The superseded memory's index row still matches; the active filter drops it.
    expect(found.coverage.textMatches).toBe(4);
  } finally {
    await tenant.cleanup();
  }
});

/** The query plan's steps for the one statement a text search runs. */
async function planOf(tenant: r<Awaited<ReturnType<typeof seeded>>>) {
  return tenant.read(async (_db, client) => {
    const statements: CompiledQuery[] = [];
    const logged = new Kysely<TenantSchema>({
      dialect: new LibsqlDialect({ client }),
      log: (event) => {
        statements.push(event.query);
      },
    });
    await searchOwnerMemories(logged, searchOf("明天见 kafe", 10), POLICY);
    expect(statements).toHaveLength(1);
    const statement = statements[0]!;
    const plan = await client.execute({
      sql: `EXPLAIN QUERY PLAN ${statement.sql}`,
      // libSQL reads the logged parameters without writing them.
      args: statement.parameters as InValue[],
    });
    return plan.rows.map((row) => String(row["detail"]));
  });
}

test("no part of a text search scans a table: the index yields the chat's rows and each is read by key", async () => {
  const tenant = await seeded([...chatA, ...chatB]);
  try {
    const plan = await planOf(tenant);
    expect(plan).toContain("SCAN memory_fts VIRTUAL TABLE INDEX 0:M2");
    expect(plan).toContain("SEARCH text USING INTEGER PRIMARY KEY (rowid=?)");
    // Every scan is of the index match, a chat key list or a CTE's own rows; tables are searched by key.
    const scans = plan.filter((step) => step.startsWith("SCAN "));
    const tables =
      /^SCAN (memory|memories|active|memory_active|vector|memory_vectors|text|memory_fts_rows|source|citation|entry|next)\b/;
    expect(scans.filter((step) => tables.test(step))).toEqual([]);
    expect(
      plan.some((step) => step.includes("memories_source_order (chat_key=?)")),
    ).toBe(true);
  } finally {
    await tenant.cleanup();
  }
});
