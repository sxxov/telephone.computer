import { EMBEDDING_DIMS } from "@server/common/llm/tasks";
import { tenantMigrations } from "@server/common/tenant-db/migrate";
import type { TenantMigration } from "@server/common/tenant-db/migrate";

export const previousTenantMigrations = tenantMigrations(EMBEDDING_DIMS);

export const nextTenantMigrations: r<readonly TenantMigration[]> = [
  ...previousTenantMigrations,
  {
    version: 2,
    minSupported: 1,
    statements: [
      "CREATE INDEX memories_subject_order ON memories(subject_ref, id)",
    ],
  },
];

export const tenantReaderRange = { oldestSchema: 1, readerVersion: 2 };
