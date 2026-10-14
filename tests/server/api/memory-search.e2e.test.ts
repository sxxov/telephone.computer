import {
  InvalidMemoriesRequest,
  MemorySearchResult,
} from "@common/contracts/http/memories";
import { MEMORY_SEARCH_QUERY_MAX_LENGTH } from "@common/contracts/limits";
import { parseResponse } from "@common/contracts/parse-response";
import { EMBED_TASK, EMBEDDING_DIMS } from "@server/common/llm/tasks";
import { vectorBytes } from "@server/common/memory/vectors";
import { createLogger } from "@server/common/platform/logger";
import { insertMemoryVectors } from "@server/common/tenant-db/queries/memory-index";
import { insertMemories } from "@server/common/tenant-db/queries/memories";
import { runTenantBatch } from "@server/common/tenant-db/queries/statements";
import { type, type Type } from "arktype";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { syntheticVector } from "../../support/embedder-fake";
import { syntheticMemories } from "../../support/memory-seed";
import { openFileTenants } from "../../support/owner-memories";
import { fakeMachines, startWorkerApi } from "../../support/worker-api";

// Memory search over HTTP (P3-05b): user 0 owns a chat of 40 memories in
// English, Malay and Chinese; user 1 has none.
const TEXTS = [
  "Jumpa di kafé esok pagi",
  "Meeting at the KAFE tomorrow",
  "明天见",
  "明天 天见",
  "我们明天见面吧",
  ...Array.from({ length: 35 }, (_, index) => `Groceries list ${index}`),
];
const logger = createLogger({ service: "test", strict: true });

let api: Awaited<ReturnType<typeof startWorkerApi>>;
let sessions: Awaited<ReturnType<typeof api.session>>[];
let chatKey: string;
let ids: string[];

beforeAll(async () => {
  api = await startWorkerApi({
    machines: fakeMachines,
    workerLeaseMs: 60_000,
    deviceConnectTimeoutMs: 60_000,
  });
  chatKey = api.chatKeys[0]!;
  const rows = syntheticMemories("search", TEXTS.length, chatKey).map(
    (row, index) => ({ ...row, content: TEXTS[index]! }),
  );
  ids = rows.map((row) => row.id);
  const tenants = await openFileTenants(api.tenantsRoot, EMBEDDING_DIMS);
  try {
    await tenants.write(api.users[0]!.userId, (_db, client) =>
      runTenantBatch(client, [
        ...insertMemories(rows),
        ...insertMemoryVectors(
          rows.map((row) => ({
            memoryId: row.id,
            model: EMBED_TASK.model,
            dims: EMBEDDING_DIMS,
            embedding: vectorBytes(
              Float32Array.from(syntheticVector(row.content, EMBEDDING_DIMS)),
            ),
          })),
        ),
      ]),
    );
  } finally {
    await tenants.close();
  }
  sessions = await Promise.all([0, 1].map((index) => api.session(index)));
}, 60_000);

afterAll(async () => {
  await api.cleanup();
});

async function get<S extends Type>(user: number, path: string, schema: S) {
  const response = await sessions[user]!(path);
  const body = parseResponse(schema, await response.json()) as unknown;
  if (body instanceof type.errors) throw new Error("Invalid search response");
  return { status: response.status, body: body as S["infer"] };
}

const searchPath = (q: string, chat = chatKey) =>
  `/v2/memories/search?q=${encodeURIComponent(q)}&chatKey=${chat}`;

/** The usage ledger's embed rows for user 0's searches. */
async function searchUsage() {
  return api.control.db
    .selectFrom("usage_ledger")
    .select(["job_id", "task", "model", "group_id", "input_tokens"])
    .where("tenant_id", "=", api.users[0]!.userId)
    .where("job_id", "like", "memory_search.%")
    .execute();
}

test("an owner's text search ranks the memories that hold the words first, records the embedding's usage, and finds nothing in another user's chat", async () => {
  for (const [q, expected] of [
    ["kafe", [0, 1]],
    ["明天见", [2, 4]],
  ] as const) {
    const started = performance.now();
    const found = await get(0, searchPath(q), MemorySearchResult);
    logger.info("memory.search_latency", {
      count: TEXTS.length,
      durationMs: Math.round(performance.now() - started),
    });
    expect(found.status).toBe(200);
    if (found.body.kind !== "memories") throw new Error(found.body.kind);
    // The default limit (50) returns the whole chat, the text matches first.
    expect(found.body.items).toHaveLength(TEXTS.length);
    const top = found.body.items.slice(0, expected.length);
    expect(top.map((item) => item.id).sort()).toEqual(
      expected.map((index) => ids[index]!).sort(),
    );
    expect(top.map((item) => item.text).sort()).toEqual(
      expected.map((index) => TEXTS[index]!).sort(),
    );
  }
  const usage = await searchUsage();
  expect(usage).toHaveLength(2);
  expect(
    usage.every(
      (row) =>
        row.task === "embed" &&
        row.model === EMBED_TASK.model &&
        row.group_id === null &&
        row.input_tokens === 8,
    ),
  ).toBe(true);
  // User 1 searches their own memory database, which holds no memories of the chat.
  expect(await get(1, searchPath("kafe"), MemorySearchResult)).toEqual({
    status: 200,
    body: { kind: "memories", items: [] },
  });
  const limited = await get(
    0,
    `${searchPath("Meeting")}&limit=5`,
    MemorySearchResult,
  );
  if (limited.body.kind !== "memories") throw new Error(limited.body.kind);
  expect(limited.body.items.map((item) => item.id)[0]).toBe(ids[1]);
  expect(limited.body.items).toHaveLength(5);
});

test("a query with nothing to search for finds nothing and costs no embedding", async () => {
  const before = await searchUsage();
  expect(await get(0, searchPath("!!! ？"), MemorySearchResult)).toEqual({
    status: 200,
    body: { kind: "memories", items: [] },
  });
  expect(await searchUsage()).toEqual(before);
});

test("a query longer than one line, a missing chat or an unknown parameter is an invalid request", async () => {
  for (const path of [
    searchPath("a".repeat(MEMORY_SEARCH_QUERY_MAX_LENGTH + 1)),
    "/v2/memories/search?q=kafe",
    `${searchPath("kafe")}&cursor=1`,
    `${searchPath("kafe")}&q=again`,
  ])
    expect(await get(0, path, InvalidMemoriesRequest)).toEqual({
      status: 400,
      body: { kind: "invalid_request" },
    });
  const longest = await get(
    0,
    searchPath("a".repeat(MEMORY_SEARCH_QUERY_MAX_LENGTH)),
    MemorySearchResult,
  );
  expect(longest.status).toBe(200);
});
