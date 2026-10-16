import { rm, stat } from "node:fs/promises";
import { tenantDbFile } from "./provider";
import type { TursoPlatform } from "./turso-provider";

/** `missing` means there was no database to erase, which is as good as erased. */
type TenantErasure = { kind: "erased" } | { kind: "missing" };

/**
 * Erases one tenant's whole database, memories, vectors and metadata with it
 * (P3-15). Idempotent: erasing again answers `missing`.
 */
export interface TenantDbEraser {
  erase(tenantId: string, signal: AbortSignal): Promise<TenantErasure>;
}

// What a local libSQL database keeps beside its main file.
const FILE_SUFFIXES = ["", "-wal", "-shm", "-journal", "-info"];

/** Erases the file a file provider keeps for the tenant, with its write-ahead log and side files. */
export function createFileTenantDbEraser(root: string): r<TenantDbEraser> {
  return {
    async erase(tenantId, signal) {
      signal.throwIfAborted();
      const file = tenantDbFile(root, tenantId);
      const present = await stat(file).then(
        () => true,
        (error: unknown) => {
          if (
            error instanceof Error &&
            "code" in error &&
            error.code === "ENOENT"
          )
            return false;
          throw error;
        },
      );
      await Promise.all(
        FILE_SUFFIXES.map((suffix) => rm(`${file}${suffix}`, { force: true })),
      );
      return present ? { kind: "erased" } : { kind: "missing" };
    },
  };
}

/**
 * Deletes the tenant's Turso database through the platform API. `nameOf`
 * reads the database name the control DB recorded; a tenant with none has no
 * database.
 */
export function createTursoTenantDbEraser(
  platform: r<TursoPlatform>,
  nameOf: r<(tenantId: string) => Promise<string | null>>,
): r<TenantDbEraser> {
  return {
    async erase(tenantId, signal) {
      const name = await nameOf(tenantId);
      if (name === null) return { kind: "missing" };
      const result = await platform.delete(name, signal);
      return result.kind === "deleted"
        ? { kind: "erased" }
        : { kind: "missing" };
    },
  };
}
