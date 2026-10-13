import type { Client, InStatement } from "@libsql/client";
import { TENANT_STATEMENT_MAX_PARAMETERS } from "../limits";

/** A bound value; a `Uint8Array` binds as a BLOB (a vector's float32 bytes). */
export type TenantValue = string | number | null | Uint8Array;
/** One SQL statement of a tenant batch, built without a connection. */
export type TenantStatement = {
  readonly sql: string;
  readonly args: readonly TenantValue[];
};

/**
 * `INSERT … VALUES` over many rows, split so no statement binds more than
 * `TENANT_STATEMENT_MAX_PARAMETERS` values. `suffix` follows each VALUES list.
 */
export function insertRows(
  head: string,
  rows: readonly (readonly TenantValue[])[],
  suffix = "",
): TenantStatement[] {
  const width = rows[0]?.length ?? 1;
  const perStatement = Math.max(
    1,
    Math.floor(TENANT_STATEMENT_MAX_PARAMETERS / width),
  );
  const placeholder = `(${new Array<string>(width).fill("?").join(", ")})`;
  const statements: TenantStatement[] = [];
  for (let start = 0; start < rows.length; start += perStatement) {
    const chunk = rows.slice(start, start + perStatement);
    statements.push({
      sql: `${head} VALUES ${chunk.map(() => placeholder).join(", ")}${suffix}`,
      args: chunk.flat(),
    });
  }
  return statements;
}

/** A list of `?` for an `IN (…)` over `count` values. */
export function placeholders(count: number): string {
  return new Array<string>(count).fill("?").join(", ");
}

/** Runs statements as one atomic libSQL write batch. */
export function runTenantBatch(
  client: Client,
  statements: readonly TenantStatement[],
) {
  // libSQL consumes the readonly argument arrays without writing them.
  return client.batch(statements as InStatement[], "write");
}
