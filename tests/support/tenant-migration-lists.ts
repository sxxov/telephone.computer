import { EMBEDDING_DIMS } from "@server/common/llm/tasks";
import { tenantMigrations } from "@server/common/tenant-db/migrate";
import type { TenantMigration } from "@server/common/tenant-db/migrate";

/**
 * The baseline alone, and the baseline with a test-only version 2: the
 * migrator tests upgrade an N−1 tenant to N with them, whatever the
 * production list holds by now.
 */
export const previousTenantMigrations = tenantMigrations(EMBEDDING_DIMS).slice(
  0,
  1,
);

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
