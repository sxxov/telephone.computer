import { AppError } from "@server/common/platform/errors";
import type { TenantAccess, TenantDbProvider } from "./provider";

export type TursoDatabase = {
  id: string;
  name: string;
  hostname: string;
  group: string;
};

export interface TursoPlatform {
  inspect(
    name: string,
    signal: AbortSignal,
  ): Promise<{ kind: "found"; database: TursoDatabase } | { kind: "missing" }>;
  create(
    name: string,
    signal: AbortSignal,
  ): Promise<
    { kind: "created"; database: TursoDatabase } | { kind: "already_exists" }
  >;
  mint(
    name: string,
    access: TenantAccess,
    signal: AbortSignal,
  ): Promise<{ authToken: string; expiresAt: number }>;
  delete(
    name: string,
    signal: AbortSignal,
  ): Promise<{ kind: "deleted" } | { kind: "missing" }>;
}

export function createTursoTenantDbProvider(
  platform: r<TursoPlatform>,
  routing: r<
    (tenantId: string) => Promise<{ name: string; hostname: string } | null>
  >,
  resolveTimeoutMs: number,
): r<TenantDbProvider> {
  return {
    async resolve(tenantId, access) {
      const database = await routing(tenantId);
      if (database === null)
        throw new AppError("tenant_database_unavailable", {});
      const token = await platform.mint(
        database.name,
        access,
        AbortSignal.timeout(resolveTimeoutMs),
      );
      return {
        url: `libsql://${database.hostname}`,
        authToken: token.authToken,
        expiresAt: token.expiresAt,
      };
    },
  };
}
