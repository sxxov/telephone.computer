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

export async function createFileTenantDbProvider(
  root: string,
): Promise<r<TenantDbProvider>> {
  await mkdir(root, { recursive: true });
  return {
    resolve: async (tenantId: string) => ({
      url: pathToFileURL(join(root, `${encodeURIComponent(tenantId)}.db`)).href,
      expiresAt: Infinity,
    }),
  };
}
