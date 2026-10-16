import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

export type TenantAccess = "read" | "write";
export type TenantConnection = {
  url: string;
  authToken?: string;
  expiresAt: number;
};

export interface TenantDbProvider {
  resolve(tenantId: string, access: TenantAccess): Promise<TenantConnection>;
}

/** The file a tenant's database lives in under a file provider's root. */
export function tenantDbFile(root: string, tenantId: string): string {
  return join(root, `${encodeURIComponent(tenantId)}.db`);
}

export async function createFileTenantDbProvider(
  root: string,
): Promise<r<TenantDbProvider>> {
  await mkdir(root, { recursive: true });
  return {
    resolve: async (tenantId: string) => ({
      url: pathToFileURL(tenantDbFile(root, tenantId)).href,
      expiresAt: Infinity,
    }),
  };
}
