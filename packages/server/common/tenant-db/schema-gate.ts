import type { openTenantClient, TenantSchemaVersion } from "./client";
import type { TenantAccess } from "./provider";

/**
 * Which tenant schemas this code may use (C114). It reads a schema S when
 * `oldestSchema ≤ S` and S's `min_supported ≤ readerVersion`, and writes it
 * only when also `S ≥ writerVersion` (default `readerVersion`): the tables
 * its writes name exist from that version on. Reads of an older tenant keep
 * working while the fleet migrator upgrades it.
 */
export type SchemaRange = {
  oldestSchema: number;
  readerVersion: number;
  writerVersion?: number;
};
export type PoolResult<T> =
  { kind: "ready"; value: T } | { kind: "schema_unsupported" };
/** A write also answers `schema_migrating`, without running its work, while the tenant is behind `writerVersion`. */
export type WriteResult<T> = PoolResult<T> | { kind: "schema_migrating" };
type Gate = "ready" | "schema_unsupported" | "schema_migrating";

export function checkSchemaRange(range: r<SchemaRange>): void {
  const { oldestSchema, readerVersion, writerVersion } = range;
  const writer = writerVersion ?? readerVersion;
  if (
    ![oldestSchema, readerVersion, writer].every(Number.isSafeInteger) ||
    oldestSchema < 1 ||
    readerVersion < oldestSchema ||
    writer < oldestSchema ||
    writer > readerVersion
  )
    throw new RangeError("Invalid supported schema range");
}

function readable(
  schema: r<TenantSchemaVersion> | undefined,
  range: r<SchemaRange>,
): schema is r<TenantSchemaVersion> {
  return (
    schema !== undefined &&
    range.oldestSchema <= schema.version &&
    schema.minSupported <= range.readerVersion
  );
}

/**
 * Whether `access` may use the tenant's schema. A write to a tenant behind
 * `writerVersion` reads the schema again first: another replica's migration
 * may have landed since this client read it.
 */
export async function schemaGate(
  tenant: Awaited<ReturnType<typeof openTenantClient>>,
  access: TenantAccess,
  range: r<SchemaRange>,
): Promise<{ gate: Gate; version?: number }> {
  const schema = await tenant.schema();
  if (!readable(schema, range)) return { gate: "schema_unsupported" };
  const writer = range.writerVersion ?? range.readerVersion;
  if (access === "read" || schema.version >= writer) return { gate: "ready" };
  const fresh = await tenant.schema(true);
  if (readable(fresh, range) && fresh.version >= writer)
    return { gate: "ready" };
  return { gate: "schema_migrating", version: fresh?.version ?? 0 };
}
