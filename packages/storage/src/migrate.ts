import { Migrator, type Kysely } from "kysely";

import { controlFoundationMigration } from "../migrations/control/001-foundation.js";
import { controlGroupDomainMigration } from "../migrations/control/002-group-domain.js";
import { controlBetterAuthMigration } from "../migrations/control/003-better-auth.js";
import { controlTenantProvisioningMigration } from "../migrations/control/004-tenant-provisioning.js";
import { controlProvisioningClaimMigration } from "../migrations/control/005-provisioning-claim.js";
import { controlSuggestionPublicationMigration } from "../migrations/control/006-suggestion-publication.js";
import { controlSourceCacheBarrierMigration } from "../migrations/control/007-source-cache-barrier.js";
import { controlIngestDevicesMigration } from "../migrations/control/008-ingest-devices.js";
import { controlSourceTimePrecisionMigration } from "../migrations/control/009-source-time-precision.js";
import { controlSourceLinksMigration } from "../migrations/control/010-source-links.js";
import { controlSourceCacheRejectionMigration } from "../migrations/control/011-source-cache-rejection.js";
import { controlIngestReservationsMigration } from "../migrations/control/012-ingest-reservations.js";
import { controlSourceCacheRevisionMigration } from "../migrations/control/013-source-cache-revision.js";
import { controlContextReadGrantsMigration } from "../migrations/control/014-context-read-grants.js";
import { tenantFoundation } from "../migrations/tenant/001-foundation.js";
import { tenantIdentityMigration } from "../migrations/tenant/002-tenant-identity.js";
import { tenantReplyabilityMigration } from "../migrations/tenant/003-replyability.js";
import { tenantSourceIdentityMigration } from "../migrations/tenant/004-source-identity.js";
import { tenantSourceMessageTimeMigration } from "../migrations/tenant/005-source-message-time.js";
import { tenantMemoryCalendarMigration } from "../migrations/tenant/006-memory-calendar.js";
import { tenantProcessingOutcomesMigration } from "../migrations/tenant/007-processing-outcomes.js";
import { tenantSourceTimePrecisionMigration } from "../migrations/tenant/008-source-time-precision.js";
import { tenantSourceChangeRejectionsMigration } from "../migrations/tenant/009-source-change-rejections.js";
import { tenantIngestFenceClaimsMigration } from "../migrations/tenant/010-ingest-fence-claims.js";
import { tenantReceivedManifestsMigration } from "../migrations/tenant/011-received-manifests.js";
import { tenantSourceRevisionClaimsMigration } from "../migrations/tenant/012-source-revision-claims.js";
import { tenantObservedWorkMigration } from "../migrations/tenant/013-observed-work-receipts.js";
import { tenantObservedContextProofsMigration } from "../migrations/tenant/014-observed-snapshot-context-proofs.js";
import { controlObservedWorkMigration } from "../migrations/control/015-observed-work-saga.js";
import { controlIngestReservationHistoryMigration } from "../migrations/control/016-ingest-reservation-history.js";
import { controlPlannedLocalSlotUpgradesMigration } from "../migrations/control/017-planned-local-slot-upgrades.js";
import { tenantIngestFenceTerminalsMigration } from "../migrations/tenant/015-ingest-fence-terminals.js";
import { controlAdmittedUploadContinuationsMigration } from "../migrations/control/018-admitted-upload-continuations.js";
import { tenantAdmittedUploadContinuationsMigration } from "../migrations/tenant/016-admitted-upload-continuations.js";
import type { ControlSchema } from "./control.js";
import type { TenantSchema } from "./tenant.js";

export async function migrateTenant(
  db: wr<Kysely<TenantSchema>>,
): Promise<void> {
  const result = await new Migrator({
    db,
    provider: {
      async getMigrations() {
        return {
          "001-foundation": tenantFoundation,
          "002-tenant-identity": tenantIdentityMigration,
          "003-replyability": tenantReplyabilityMigration,
          "004-source-identity": tenantSourceIdentityMigration,
          "005-source-message-time": tenantSourceMessageTimeMigration,
          "006-memory-calendar": tenantMemoryCalendarMigration,
          "007-processing-outcomes": tenantProcessingOutcomesMigration,
          "008-source-time-precision": tenantSourceTimePrecisionMigration,
          "009-source-change-rejections": tenantSourceChangeRejectionsMigration,
          "010-ingest-fence-claims": tenantIngestFenceClaimsMigration,
          "011-received-manifests": tenantReceivedManifestsMigration,
          "012-source-revision-claims": tenantSourceRevisionClaimsMigration,
          "013-observed-work-receipts": tenantObservedWorkMigration,
          "014-observed-snapshot-context-proofs":
            tenantObservedContextProofsMigration,
          "015-ingest-fence-terminals": tenantIngestFenceTerminalsMigration,
          "016-admitted-upload-continuations":
            tenantAdmittedUploadContinuationsMigration,
        };
      },
    },
  }).migrateToLatest();
  if (result.error !== undefined) throw result.error;
}

export async function migrateControl(
  db: wr<Kysely<ControlSchema>>,
): Promise<void> {
  const result = await new Migrator({
    db,
    provider: {
      async getMigrations() {
        return {
          "001-foundation": controlFoundationMigration,
          "002-group-domain": controlGroupDomainMigration,
          "003-better-auth": controlBetterAuthMigration,
          "004-tenant-provisioning": controlTenantProvisioningMigration,
          "005-provisioning-claim": controlProvisioningClaimMigration,
          "006-suggestion-publication": controlSuggestionPublicationMigration,
          "007-source-cache-barrier": controlSourceCacheBarrierMigration,
          "008-ingest-devices": controlIngestDevicesMigration,
          "009-source-time-precision": controlSourceTimePrecisionMigration,
          "010-source-links": controlSourceLinksMigration,
          "011-source-cache-rejection": controlSourceCacheRejectionMigration,
          "012-ingest-reservations": controlIngestReservationsMigration,
          "013-source-cache-revision": controlSourceCacheRevisionMigration,
          "014-context-read-grants": controlContextReadGrantsMigration,
          "015-observed-work-saga": controlObservedWorkMigration,
          "016-ingest-reservation-history":
            controlIngestReservationHistoryMigration,
          "017-planned-local-slot-upgrades":
            controlPlannedLocalSlotUpgradesMigration,
          "018-admitted-upload-continuations":
            controlAdmittedUploadContinuationsMigration,
        };
      },
    },
  }).migrateToLatest();
  if (result.error !== undefined) throw result.error;
}
