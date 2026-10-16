import { parseResponse } from "@common/contracts/parse-response";
import { EMBED_TASK, EMBEDDING_DIMS } from "@server/common/llm/tasks";
import { vectorBytes } from "@server/common/memory/vectors";
import type { MemoryRow } from "@server/common/tenant-db/queries/memories";
import { insertMemories } from "@server/common/tenant-db/queries/memories";
import { insertMemoryVectors } from "@server/common/tenant-db/queries/memory-index";
import { runTenantBatch } from "@server/common/tenant-db/queries/statements";
import type { ControlDb } from "@server/common/control-db/client";
import { type, type Type } from "arktype";
import { sql } from "kysely";
import { syntheticVector } from "./embedder-fake";
import { seedHistory } from "./memory-history";
import { syntheticMemories } from "./memory-seed";
import { openFileTenants } from "./owner-memories";
import { fakeMachines, startWorkerApi, type WorkerApi } from "./worker-api";

// The users of the worker API, as the memory search and read tests use them: user 0 owns chat A (assigned to
// the workspace) and chat B (not); user 1, a member of the workspace, shows the same conversation as chat A
// from their own chat, which they assign, and has a chat C they do not; user 2 is in no workspace with either.
export const CHAT_B = "b".repeat(64);
export const CHAT_C = "c".repeat(64);
export const MEMBER_CHAT = "7".repeat(64);
export const OUTSIDER_CHAT = "e".repeat(64);
/** What a member with no profile name is called. */
export const FALLBACK_NAME = "A Space member";
/** The name user 0 goes by (M13); user 1 has none, so others see FALLBACK_NAME. */
export const MEMBER_NAME = "Aisha Rahman";

/** One user's memories, as `[chat key, text]`, each with a vector of its text, as the API's fake embedder makes. */
export type Seeded = {
  user: number;
  chatKey: string;
  /** Keeps the ids of two seeds of one chat apart. */
  name?: string;
  texts: readonly string[];
};

export function memoryRows(
  prefix: string,
  chatKey: string,
  texts: readonly string[],
): MemoryRow[] {
  return syntheticMemories(prefix, texts.length, chatKey).map((row, index) => ({
    ...row,
    content: texts[index]!,
  }));
}

/** Writes memories with a text index and a vector each into one user's tenant. */
async function putMemories(
  tenantsRoot: string,
  tenantId: string,
  rows: readonly r<MemoryRow>[],
) {
  const tenants = await openFileTenants(tenantsRoot, EMBEDDING_DIMS);
  try {
    await tenants.write(tenantId, (_db, client) =>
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
}

/** Writes memories without vectors but with their history, citations and sources (the browsing tests' seed). */
export async function putHistory(
  tenantsRoot: string,
  tenantId: string,
  history: Parameters<typeof seedHistory>[1],
) {
  const tenants = await openFileTenants(tenantsRoot, EMBEDDING_DIMS);
  try {
    await tenants.write(tenantId, (_db, client) =>
      seedHistory(client, history),
    );
  } finally {
    await tenants.close();
  }
}

async function registerChats(
  control: ControlDb,
  users: readonly string[],
  groupId: string,
  chatA: string,
) {
  const registered = [
    [0, CHAT_B, null],
    [1, MEMBER_CHAT, chatA],
    [1, CHAT_C, null],
    [2, OUTSIDER_CHAT, null],
  ] as const;
  for (const [user, chatKey, canonical] of registered)
    await control.run(
      control.db.insertInto("chats").values({
        id: `${users[user]!}-${chatKey.slice(0, 8)}`,
        owner_tenant_id: users[user]!,
        chat_key: chatKey,
        network: "whatsapp",
        account_id: `account-${String(user)}`,
        realm_id: null,
        conversation_id: `conversation-${chatKey.slice(0, 8)}`,
        canonical_chat_id: canonical,
      }),
    );
  // User 1 assigns their chat of the conversation to the workspace, and not chat C.
  await control.run(
    control.db.insertInto("group_assignments").values({
      id: "member-assignment",
      group_id: groupId,
      owner_tenant_id: users[1]!,
      mode: "chat",
      chat_key: MEMBER_CHAT,
      created_at: 1000,
    }),
  );
}

type WorldOptions = Parameters<typeof startWorkerApi>[0];

/**
 * A worker API with the users above, their chats registered and `seeds` (given the API, for chat A's key)
 * written into their tenants. `options` overrides the API's, for example to slow a tenant's open.
 */
export async function startSearchWorld(
  seeds: (chatA: string) => readonly r<Seeded>[],
  options: Partial<WorldOptions> = {},
) {
  const api = await startWorkerApi({
    machines: fakeMachines,
    workerLeaseMs: 60_000,
    deviceConnectTimeoutMs: 60_000,
    ...options,
  });
  try {
    const users = api.users.map((user) => user.userId);
    await registerChats(api.control, users, api.groupId, api.chatKeys[0]!);
    await api.control.run(
      sql`UPDATE "user" SET name = CASE id WHEN ${users[0]!} THEN ${MEMBER_NAME} ELSE '' END
        WHERE id IN (${users[0]!}, ${users[1]!})`,
    );
    for (const seed of seeds(api.chatKeys[0]!))
      await putMemories(
        api.tenantsRoot,
        users[seed.user]!,
        memoryRows(
          `u${seed.user}-${seed.name ?? seed.chatKey.slice(0, 4)}`,
          seed.chatKey,
          seed.texts,
        ),
      );
    const sessions = await Promise.all(
      [0, 1, 2].map((user) => api.session(user)),
    );
    return {
      api,
      /** One call as `user`, its answer read as the app reads it. */
      async call<S extends Type>(
        user: number,
        schema: S,
        path: string,
        body?: r<Record<string, unknown>>,
        method?: Parameters<(typeof sessions)[number]>[2],
      ) {
        const response = await sessions[user]!(path, body, method);
        const parsed = parseResponse(schema, await response.json()) as unknown;
        if (parsed instanceof type.errors) throw new Error("Invalid answer");
        return { status: response.status, body: parsed as S["infer"] };
      },
      /** Runs a control statement, as a test acts on the workspace. */
      act: (query: ReturnType<typeof sql>) => api.control.run(query),
      /** The usage ledger's embed rows of user `user`'s searches. */
      async searchUsage(user = 0) {
        return api.control.db
          .selectFrom("usage_ledger")
          .select(["job_id", "task", "model", "group_id", "input_tokens"])
          .where("tenant_id", "=", api.users[user]!.userId)
          .where("job_id", "like", "memory_search.%")
          .execute();
      },
    };
  } catch (error) {
    await api.cleanup();
    throw error;
  }
}
