import type { Client } from "@libsql/client";
import type { ControlDb } from "@server/common/control-db/client";
import { migrateControlDb } from "@server/common/control-db/migrate";
import { createEligibilityQueries } from "@server/common/control-db/queries/eligibility";
import { EMBEDDING_DIMS } from "@server/common/llm/tasks";
import {
  searchGroupMemories,
  type GroupSearchContext,
  type GroupSearchPolicy,
} from "@server/common/memory/search-group";
import { searchSuggestionContext } from "@server/common/suggest/context";
import { vectorBytes } from "@server/common/memory/vectors";
import { createLogger } from "@server/common/platform/logger";
import { tenantMigrations } from "@server/common/tenant-db/migrate";
import { createTenantPool } from "@server/common/tenant-db/pool";
import {
  createFileTenantDbProvider,
  type TenantDbProvider,
} from "@server/common/tenant-db/provider";
import type { TenantSchema } from "@server/common/tenant-db/schema";
import type { Kysely } from "kysely";
import { rm } from "node:fs/promises";
import { createManualClock } from "./clock";
import { makeControlDb } from "./control-db-fixture";
import {
  seedActiveGroup,
  seedGroupOwners,
  seedSearchTenants,
  type SearchOwner,
} from "./group-search-fixture";
import { EMBEDDING_MODEL, isotropicEmbeddings } from "./owner-memories";
import { makeTempDir } from "./tmp";

export const SEARCH_GROUP = "search-group";
type Work<T> = (db: Kysely<TenantSchema>, client: Client) => Promise<T>;

type HarnessOptions = {
  /** The first owner is the group's creator and the searching actor. */
  owners: readonly r<SearchOwner>[];
  perChat: number;
  /** Owners whose tenant DB is never created: the pool finds no schema. */
  unmigrated?: readonly string[];
  /** Wraps the file provider, for example to make some owners slow. */
  provider?: (files: r<TenantDbProvider>) => r<TenantDbProvider>;
  policy?: Partial<GroupSearchPolicy>;
};

/** Production policy (GROUP_SEARCH_* and OWNER_SEARCH_POLICY in the API's limits). */
const POLICY: GroupSearchPolicy = {
  concurrency: 16,
  tenantTimeoutMs: 300,
  owner: { exactMaxRows: 20_000, overfetch: 8 },
};

/** Seeds the group, its owners and their memories; owners in `unmigrated` get no tenant DB. */
async function seedSearchGroup(
  control: ControlDb,
  root: string,
  options: r<HarnessOptions>,
) {
  await migrateControlDb(control.db);
  await seedActiveGroup(
    control,
    SEARCH_GROUP,
    options.owners[0]!.tenantId,
    1000,
  );
  await seedGroupOwners(control, SEARCH_GROUP, options.owners, 1000);
  const embed = isotropicEmbeddings(EMBEDDING_DIMS, 20261013);
  const unmigrated = new Set(options.unmigrated ?? []);
  return seedSearchTenants(
    root,
    options.owners.filter((owner) => !unmigrated.has(owner.tenantId)),
    options.perChat,
    () => embed(0),
  );
}

/** A tenant pool over the file tenants under `root`, as the API opens them. */
async function openPool(
  root: string,
  options: r<HarnessOptions>,
  logger: r<ReturnType<typeof createLogger>>,
) {
  const files = await createFileTenantDbProvider(root);
  return createTenantPool(
    options.provider?.(files) ?? files,
    createManualClock(0),
    {
      capacity: 256,
      renewBeforeMs: 0,
      busyTimeoutMs: 5000,
      requestTimeoutMs: 10_000,
    },
    { oldestSchema: 1, readerVersion: 1 },
    tenantMigrations(EMBEDDING_DIMS),
    logger,
  );
}

/** The group search and the suggestion context, run for `actor`. */
function searchesFor(context: r<GroupSearchContext>, actor: string) {
  const query = (vector: r<Float32Array>) => ({
    vector: vectorBytes(vector),
    model: EMBEDDING_MODEL,
  });
  return {
    search: (
      vector: r<Float32Array>,
      k: number,
      deadline: AbortSignal = AbortSignal.timeout(60_000),
    ) =>
      searchGroupMemories(context, {
        groupId: SEARCH_GROUP,
        actor,
        query: query(vector),
        k,
        deadline,
      }),
    /** The suggestion context, focused on `targetChatKey` when given. */
    context: (
      vector: r<Float32Array>,
      k: number,
      budget: r<{ targetChatKey?: string; maxBytes: number }>,
    ) =>
      searchSuggestionContext(context, {
        groupId: SEARCH_GROUP,
        actor,
        query: query(vector),
        k,
        deadline: AbortSignal.timeout(60_000),
        ...budget,
      }),
  };
}

/**
 * A control DB with one active group of `owners`, their file tenants holding
 * `perChat` memories per chat, and the group search over a tenant pool, as the
 * API wires it. `wrap` lets a test act before each of the fan-out's tenant reads.
 */
export async function startGroupSearch(options: r<HarnessOptions>) {
  const fixture = await makeControlDb();
  const root = await makeTempDir("telephone-computer-group-search-");
  const closers: (() => Promise<void>)[] = [
    () => rm(root, { recursive: true, force: true }),
    () => fixture.cleanup(),
  ];
  try {
    const memories = await seedSearchGroup(fixture.control, root, options);
    const lines: string[] = [];
    const logger = createLogger({
      service: "test",
      strict: true,
      sink: (line: string) => {
        lines.push(line);
      },
    });
    const pool = await openPool(root, options, logger);
    closers.unshift(() => pool.close());
    const queries = isotropicEmbeddings(EMBEDDING_DIMS, 7);
    let before = async (_tenantId: string) => undefined as void;
    const context: GroupSearchContext = {
      eligibility: createEligibilityQueries(fixture.control, {
        requiredSchemaVersion: 1,
      }),
      pool: {
        read: async <T>(
          tenantId: string,
          signal: AbortSignal,
          work: r<Work<T>>,
        ) => {
          await before(tenantId);
          return pool.read(tenantId, signal, work);
        },
      },
      logger,
      policy: { ...POLICY, ...options.policy },
    };
    return {
      control: fixture.control,
      memories,
      lines,
      logger,
      /** The pool as the fan-out reads it, with `wrap`'s step ahead of each read. */
      pool: context.pool,
      query: () => queries(0),
      /** Runs `next(tenantId)` ahead of each owner's tenant read. */
      wrap(next: (tenantId: string) => Promise<void>) {
        before = next;
      },
      ...searchesFor(context, options.owners[0]!.tenantId),
      /** The owners' file tenant DBs. */
      root,
      cleanup: async () => {
        for (const close of closers) await close();
      },
    };
  } catch (error) {
    for (const close of closers) await close();
    throw error;
  }
}
