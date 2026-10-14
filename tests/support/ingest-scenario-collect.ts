import type { ControlDb } from "@server/common/control-db/client";
import { createLlmGateway } from "@server/common/llm/gateway";
import { extractionKey } from "@server/common/memory/extract";
import { systemClock } from "@server/common/platform/clock";
import { createLogger } from "@server/common/platform/logger";
import { sql } from "kysely";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { openTenantPool } from "./commit-scenario";
import type { Plan } from "./ingest-scenario-seed";

// What the ingest load test reads back once every run is done (P2-09): each
// tenant's receipts and rows, the runs, jobs and usage in the control DB, and
// the databases' sizes on disk.

type Pool = Awaited<ReturnType<typeof openTenantPool>>;

/** The extraction keys the production worker gives each planned window. */
export function expectedReceipts(plan: r<Plan>): string[] {
  const gateway = createLlmGateway(
    "unused",
    () => Promise.reject(new Error("No model calls here")),
    systemClock,
    createLogger({ service: "test", strict: true, sink: () => undefined }),
  );
  const { model, promptRev } = gateway.revision("extract_window");
  return plan.chats
    .flatMap((item) =>
      item.windows.map((window) =>
        extractionKey({
          chatKey: item.chat.chatKey,
          windowDigest: window.digest,
          model,
          promptRev,
        }),
      ),
    )
    .sort();
}

async function tenantRows(pool: Pool, tenantId: string) {
  const rows = await pool.read(
    tenantId,
    AbortSignal.timeout(120_000),
    async (db, client) => {
      const count = async (
        table:
          | "memories"
          | "memory_citations"
          | "memory_vectors"
          | "source_messages"
          | "calendar_entries"
          | "memory_supersessions",
      ) =>
        Number(
          (
            await db
              .selectFrom(table)
              .select(({ fn }) => fn.countAll<number>().as("count"))
              .executeTakeFirstOrThrow()
          ).count,
        );
      return {
        receipts: (
          await db
            .selectFrom("processing_receipts")
            .select("extraction_key")
            .execute()
        ).map((row) => row.extraction_key),
        // A window committed twice would show as two commit times under one extraction key.
        batches: (
          await db
            .selectFrom("memories")
            .select(({ fn }) =>
              fn.count<number>("created_at").distinct().as("batches"),
            )
            .groupBy("extraction_key")
            .execute()
        ).map((row) => Number(row.batches)),
        memories: await count("memories"),
        citations: await count("memory_citations"),
        vectors: await count("memory_vectors"),
        sources: await count("source_messages"),
        calendar: await count("calendar_entries"),
        supersessions: await count("memory_supersessions"),
        // Bytes by table and index, from SQLite's page statistics.
        tables: (
          await client.execute(
            "SELECT name, SUM(pgsize) AS bytes FROM dbstat GROUP BY name",
          )
        ).rows.map((row) => ({
          name: String(row.name),
          bytes: Number(row.bytes),
        })),
      };
    },
  );
  if (rows.kind !== "ready") throw new Error("Tenant schema unsupported");
  return rows.value;
}

async function controlRows(control: ControlDb) {
  const usage = await control.db
    .selectFrom("usage_ledger")
    .select(({ fn }) => [
      "task",
      "model",
      fn.countAll<number>().as("rows"),
      fn.sum<number>("input_tokens").as("input"),
      fn.sum<number>("output_tokens").as("output"),
      fn.sum<number>("reasoning_tokens").as("reasoning"),
      fn.sum<number>("cached_tokens").as("cached"),
      fn.sum<number>("cost_micros").as("cost"),
      fn.sum<number>("reserved_cost_micros").as("reserved"),
      fn.sum<number>(sql`1 - usage_known`).as("unknown"),
    ])
    .groupBy(["task", "model"])
    .execute();
  return {
    runs: await control.db
      .selectFrom("history_runs")
      .select([
        "state",
        "windows_total",
        "windows_committed",
        "processed_messages",
      ])
      .execute(),
    jobs: await control.db
      .selectFrom("jobs")
      .select([
        "id",
        "kind",
        "state",
        "attempt",
        "error_code",
        "result_summary",
      ])
      .where("kind", "=", "history")
      .execute(),
    otherJobs: await control.db
      .selectFrom("jobs")
      .select(["kind", "state", ({ fn }) => fn.countAll<number>().as("count")])
      .where("kind", "<>", "history")
      .groupBy(["kind", "state"])
      .execute(),
    usage: usage.map((row) => ({
      task: row.task,
      model: row.model,
      rows: Number(row.rows),
      inputTokens: Number(row.input ?? 0),
      outputTokens: Number(row.output ?? 0),
      reasoningTokens: Number(row.reasoning ?? 0),
      cachedTokens: Number(row.cached ?? 0),
      costMicros: Number(row.cost ?? 0),
      reservedMicros: Number(row.reserved ?? 0),
      unknown: Number(row.unknown ?? 0),
    })),
    replyableTargets: Number(
      (
        await control.db
          .selectFrom("replyable_targets")
          .select(({ fn }) => fn.countAll<number>().as("count"))
          .executeTakeFirstOrThrow()
      ).count,
    ),
  };
}

function filesUnder(path: string): string[] {
  if (!statSync(path).isDirectory()) return [path];
  return readdirSync(path).flatMap((name) => filesUnder(join(path, name)));
}

function bytesUnder(path: string): number {
  return filesUnder(path).reduce((sum, file) => sum + statSync(file).size, 0);
}

/** The sample message texts found in any database file (with its WAL): none should be. */
function contentIn(paths: readonly string[], samples: readonly string[]) {
  const found = new Set<string>();
  for (const file of paths.flatMap(filesUnder)) {
    const bytes = readFileSync(file);
    for (const sample of samples)
      if (bytes.includes(Buffer.from(sample))) found.add(sample);
  }
  return [...found];
}

/** Receipts, rows, runs, jobs, usage and sizes once the import is done. */
export async function collectIngest(
  control: ControlDb,
  controlUrl: string,
  pool: Pool,
  tenantRoot: string,
  plan: r<Plan>,
  /** Message texts to look for in the database files; empty skips the scan. */
  samples: readonly string[],
) {
  const tenants = [...new Set(plan.chats.map((item) => item.chat.tenantId))];
  const totals = {
    receipts: [] as string[],
    batches: [] as number[],
    memories: 0,
    citations: 0,
    vectors: 0,
    sources: 0,
    calendar: 0,
    supersessions: 0,
    tableBytes: {} as Record<string, number>,
  };
  for (const tenantId of tenants) {
    const rows = await tenantRows(pool, tenantId);
    totals.receipts.push(...rows.receipts);
    totals.batches.push(...rows.batches);
    totals.memories += rows.memories;
    totals.citations += rows.citations;
    totals.vectors += rows.vectors;
    totals.sources += rows.sources;
    totals.calendar += rows.calendar;
    totals.supersessions += rows.supersessions;
    for (const table of rows.tables)
      totals.tableBytes[table.name] =
        (totals.tableBytes[table.name] ?? 0) + table.bytes;
  }
  totals.receipts.sort();
  const controlDir = join(fileURLToPath(controlUrl), "..");
  return {
    tenant: totals,
    control: await controlRows(control),
    bytes: { tenants: bytesUnder(tenantRoot), control: bytesUnder(controlDir) },
    contentFound: contentIn([tenantRoot, controlDir], samples),
  };
}
export type Collected = Awaited<ReturnType<typeof collectIngest>>;
