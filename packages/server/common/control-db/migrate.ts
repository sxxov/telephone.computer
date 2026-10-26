import { AppError } from "@server/common/platform/errors";
import { Migrator, type Kysely } from "kysely";
import { baselineMigration } from "./migrations/0001-baseline";
import { jobLeaseGuardMigration } from "./migrations/0002-job-lease-guard";
import { groupOperationsMigration } from "./migrations/0003-group-operations";
import { tenantFleetMigration } from "./migrations/0004-tenant-fleet";
import { sessionDeviceMigration } from "./migrations/0005-session-device";
import { workerMachinesMigration } from "./migrations/0006-worker-machines";
import { streamTicketsMigration } from "./migrations/0007-stream-tickets";
import { historyRunsMigration } from "./migrations/0008-history-runs";
import { replyableListingMigration } from "./migrations/0009-replyable-listing";
import { canonicalChatsMigration } from "./migrations/0010-canonical-chats";
import { changeFeedMigration } from "./migrations/0011-change-feed";
import { groupDeletionMigration } from "./migrations/0012-group-deletion";
import { pushRevocationMigration } from "./migrations/0013-push-revocation";
import { feedDoorbellMigration } from "./migrations/0014-feed-doorbell";
import { accountDeletionMigration } from "./migrations/0015-account-deletion";
import { authNoncesMigration } from "./migrations/0016-auth-nonces";
import { clearChatMemoriesMigration } from "./migrations/0017-clear-chat-memories";
import { rememberRequestsMigration } from "./migrations/0018-remember-requests";
import { inviteLinksAndIconsMigration } from "./migrations/0019-invite-links-and-icons";
import { deviceDetailsMigration } from "./migrations/0020-device-details";
import { storeBillingMigration } from "./migrations/0021-store-billing";
import { storeCloseMigration } from "./migrations/0022-store-close";
import { deviceSetupSummaryMigration } from "./migrations/0023-device-setup-summary";
import { setupSummaryPerNetworkMigration } from "./migrations/0024-setup-summary-per-network";
import { planTermsMigration } from "./migrations/0025-plan-terms";
import { spaceUsageMigration } from "./migrations/0026-space-usage";
import { changeFeedMemoriesMigration } from "./migrations/0027-change-feed-memories";
import { historyPauseMigration } from "./migrations/0028-history-pause";
import { pendingPlanMigration } from "./migrations/0029-pending-plan";
import { emailInvitationsMigration } from "./migrations/0030-email-invitations";
import { llmSpendLimitMigration } from "./migrations/0031-llm-spend-limit";
import { dropLlmSpendLimitMigration } from "./migrations/0032-drop-llm-spend-limit";
import type { ControlSchema } from "./schema";

export async function migrateControlDb(
  db: Kysely<ControlSchema>,
): Promise<number> {
  const migrator = new Migrator({
    db,
    migrationTableName: "control_migrations",
    migrationLockTableName: "control_migrations_lock",
    provider: {
      getMigrations: async () => ({
        "0001-baseline": baselineMigration,
        "0002-job-lease-guard": jobLeaseGuardMigration,
        "0003-group-operations": groupOperationsMigration,
        "0004-tenant-fleet": tenantFleetMigration,
        "0005-session-device": sessionDeviceMigration,
        "0006-worker-machines": workerMachinesMigration,
        "0007-stream-tickets": streamTicketsMigration,
        "0008-history-runs": historyRunsMigration,
        "0009-replyable-listing": replyableListingMigration,
        "0010-canonical-chats": canonicalChatsMigration,
        "0011-change-feed": changeFeedMigration,
        "0012-group-deletion": groupDeletionMigration,
        "0013-push-revocation": pushRevocationMigration,
        "0014-feed-doorbell": feedDoorbellMigration,
        "0015-account-deletion": accountDeletionMigration,
        "0016-auth-nonces": authNoncesMigration,
        "0017-clear-chat-memories": clearChatMemoriesMigration,
        "0018-remember-requests": rememberRequestsMigration,
        "0019-invite-links-and-icons": inviteLinksAndIconsMigration,
        "0020-device-details": deviceDetailsMigration,
        "0021-store-billing": storeBillingMigration,
        "0022-store-close": storeCloseMigration,
        "0023-device-setup-summary": deviceSetupSummaryMigration,
        "0024-setup-summary-per-network": setupSummaryPerNetworkMigration,
        "0025-plan-terms": planTermsMigration,
        "0026-space-usage": spaceUsageMigration,
        "0027-change-feed-memories": changeFeedMemoriesMigration,
        "0028-history-pause": historyPauseMigration,
        "0029-pending-plan": pendingPlanMigration,
        "0030-email-invitations": emailInvitationsMigration,
        "0031-llm-spend-limit": llmSpendLimitMigration,
        "0032-drop-llm-spend-limit": dropLlmSpendLimitMigration,
      }),
    },
  });
  const result = await migrator.migrateToLatest();
  if (result.error !== undefined)
    throw new AppError("control_db_migration_failed", { cause: result.error });
  return (
    result.results?.filter((migration) => migration.status === "Success")
      .length ?? 0
  );
}
