import { sql, type Kysely, type Migration, type Transaction } from "kysely";

export const PLANNED_LOCAL_SLOT_UPGRADES_SQL = `CREATE TABLE planned_local_slot_upgrades (
  upgrade_id TEXT NOT NULL PRIMARY KEY CHECK(length(CAST(upgrade_id AS BLOB)) BETWEEN 1 AND 256),
  run_id TEXT NOT NULL UNIQUE CHECK(length(CAST(run_id AS BLOB)) BETWEEN 1 AND 256),
  actor_id TEXT NOT NULL CHECK(length(CAST(actor_id AS BLOB)) BETWEEN 1 AND 256),
  group_id TEXT NOT NULL CHECK(length(CAST(group_id AS BLOB)) BETWEEN 1 AND 256),
  tenant_id TEXT NOT NULL CHECK(length(CAST(tenant_id AS BLOB)) BETWEEN 1 AND 256),
  owner_database_name TEXT NOT NULL CHECK(length(CAST(owner_database_name AS BLOB)) BETWEEN 1 AND 256),
  slot_id TEXT NOT NULL UNIQUE CHECK(length(CAST(slot_id AS BLOB)) BETWEEN 1 AND 256),
  phase TEXT NOT NULL CHECK(phase IN ('slot_quarantined','candidate_created','candidate_verified','published')),
  old_resource_payload TEXT NOT NULL CHECK(length(CAST(old_resource_payload AS BLOB)) BETWEEN 1 AND 4096),
  owner_root_path TEXT NOT NULL CHECK(length(CAST(owner_root_path AS BLOB)) BETWEEN 1 AND 4096),
  journal_path TEXT NOT NULL CHECK(length(CAST(journal_path AS BLOB)) BETWEEN 1 AND 4096),
  mode_marker_path TEXT NOT NULL CHECK(length(CAST(mode_marker_path AS BLOB)) BETWEEN 1 AND 4096),
  old_worker_origin TEXT NOT NULL CHECK(length(CAST(old_worker_origin AS BLOB)) BETWEEN 1 AND 512 AND old_worker_origin LIKE 'https://%'),
  control_origin TEXT NOT NULL CHECK(length(CAST(control_origin AS BLOB)) BETWEEN 1 AND 512 AND control_origin LIKE 'https://%'),
  old_wss_path TEXT NOT NULL CHECK(length(CAST(old_wss_path AS BLOB)) BETWEEN 1 AND 256),
  old_lifecycle_authority_id TEXT NOT NULL CHECK(length(CAST(old_lifecycle_authority_id AS BLOB)) BETWEEN 1 AND 256),
  old_clean_receipt_id TEXT NOT NULL CHECK(length(CAST(old_clean_receipt_id AS BLOB)) BETWEEN 1 AND 256),
  parent_session_id TEXT NOT NULL CHECK(length(CAST(parent_session_id AS BLOB)) BETWEEN 1 AND 256),
  old_credential_digest TEXT NOT NULL CHECK(length(old_credential_digest)=64 AND old_credential_digest NOT GLOB '*[^0-9a-f]*'),
  handoff_sha256 TEXT NOT NULL CHECK(length(handoff_sha256)=64 AND handoff_sha256 NOT GLOB '*[^0-9a-f]*'),
  claim_sha256 TEXT NOT NULL CHECK(length(claim_sha256)=64 AND claim_sha256 NOT GLOB '*[^0-9a-f]*'),
  tls_ca_der_sha256 TEXT NOT NULL CHECK(length(tls_ca_der_sha256)=64 AND tls_ca_der_sha256 NOT GLOB '*[^0-9a-f]*'),
  control_tls_leaf_der_sha256 TEXT NOT NULL CHECK(length(control_tls_leaf_der_sha256)=64 AND control_tls_leaf_der_sha256 NOT GLOB '*[^0-9a-f]*'),
  worker_tls_leaf_der_sha256 TEXT NOT NULL CHECK(length(worker_tls_leaf_der_sha256)=64 AND worker_tls_leaf_der_sha256 NOT GLOB '*[^0-9a-f]*'),
  journal_prefix_sha256 TEXT NOT NULL CHECK(length(journal_prefix_sha256)=64 AND journal_prefix_sha256 NOT GLOB '*[^0-9a-f]*'),
  mode_marker_sha256 TEXT NOT NULL CHECK(length(mode_marker_sha256)=64 AND mode_marker_sha256 NOT GLOB '*[^0-9a-f]*'),
  historical_acceptance_bindings_sha256 TEXT NOT NULL CHECK(length(historical_acceptance_bindings_sha256)=64 AND historical_acceptance_bindings_sha256 NOT GLOB '*[^0-9a-f]*'),
  unresolved_batch_body_sha256 TEXT NOT NULL CHECK(length(unresolved_batch_body_sha256)=64 AND unresolved_batch_body_sha256 NOT GLOB '*[^0-9a-f]*'),
  unresolved_batch_evidence_sha256 TEXT NOT NULL CHECK(length(unresolved_batch_evidence_sha256)=64 AND unresolved_batch_evidence_sha256 NOT GLOB '*[^0-9a-f]*'),
  old_owner_registry_digest TEXT NOT NULL CHECK(length(old_owner_registry_digest)=64 AND old_owner_registry_digest NOT GLOB '*[^0-9a-f]*'),
  new_owner_registry_digest TEXT NOT NULL CHECK(length(new_owner_registry_digest)=64 AND new_owner_registry_digest NOT GLOB '*[^0-9a-f]*'),
  old_verified_at TEXT NOT NULL CHECK(length(old_verified_at)=24),
  parent_exit_code INTEGER NOT NULL CHECK(parent_exit_code=0),
  owner_close_completed INTEGER NOT NULL CHECK(owner_close_completed=1),
  owner_root_absent INTEGER NOT NULL CHECK(owner_root_absent=1),
  journal_device INTEGER NOT NULL CHECK(typeof(journal_device)='integer' AND journal_device BETWEEN 0 AND 9007199254740991),
  journal_inode INTEGER NOT NULL CHECK(typeof(journal_inode)='integer' AND journal_inode BETWEEN 1 AND 9007199254740991),
  journal_byte_length INTEGER NOT NULL CHECK(typeof(journal_byte_length)='integer' AND journal_byte_length BETWEEN 0 AND 9007199254740991),
  known_calls INTEGER NOT NULL CHECK(typeof(known_calls)='integer' AND known_calls BETWEEN 0 AND 9007199254740991),
  unknown_calls INTEGER NOT NULL CHECK(typeof(unknown_calls)='integer' AND unknown_calls BETWEEN 0 AND 9007199254740991),
  in_flight_calls INTEGER NOT NULL CHECK(typeof(in_flight_calls)='integer' AND in_flight_calls BETWEEN 0 AND 9007199254740991),
  remaining_calls INTEGER NOT NULL CHECK(typeof(remaining_calls)='integer' AND remaining_calls BETWEEN 0 AND 9007199254740991),
  provider_call_cap INTEGER NOT NULL CHECK(typeof(provider_call_cap)='integer' AND provider_call_cap BETWEEN 0 AND 9007199254740991),
  historical_acceptance_count INTEGER NOT NULL CHECK(typeof(historical_acceptance_count)='integer' AND historical_acceptance_count BETWEEN 0 AND 128),
  historical_acceptance_ids_payload TEXT NOT NULL CHECK(length(CAST(historical_acceptance_ids_payload AS BLOB)) BETWEEN 2 AND 16384),
  unresolved_batch_id TEXT NOT NULL CHECK(length(CAST(unresolved_batch_id AS BLOB)) BETWEEN 1 AND 256),
  created_at TEXT NOT NULL CHECK(length(created_at)=24),
  candidate_resource_payload TEXT CHECK(candidate_resource_payload IS NULL OR length(CAST(candidate_resource_payload AS BLOB)) BETWEEN 1 AND 4096),
  candidate_worker_origin TEXT CHECK(candidate_worker_origin IS NULL OR length(CAST(candidate_worker_origin AS BLOB)) BETWEEN 1 AND 512),
  candidate_control_origin TEXT CHECK(candidate_control_origin IS NULL OR length(CAST(candidate_control_origin AS BLOB)) BETWEEN 1 AND 512),
  candidate_wss_path TEXT CHECK(candidate_wss_path IS NULL OR length(CAST(candidate_wss_path AS BLOB)) BETWEEN 1 AND 256),
  candidate_lifecycle_authority_id TEXT CHECK(candidate_lifecycle_authority_id IS NULL OR length(CAST(candidate_lifecycle_authority_id AS BLOB)) BETWEEN 1 AND 256),
  candidate_creation_receipt_id TEXT CHECK(candidate_creation_receipt_id IS NULL OR length(CAST(candidate_creation_receipt_id AS BLOB)) BETWEEN 1 AND 256),
  candidate_clean_receipt_id TEXT CHECK(candidate_clean_receipt_id IS NULL OR length(CAST(candidate_clean_receipt_id AS BLOB)) BETWEEN 1 AND 256),
  candidate_credential_digest TEXT CHECK(candidate_credential_digest IS NULL OR (length(candidate_credential_digest)=64 AND candidate_credential_digest NOT GLOB '*[^0-9a-f]*')),
  candidate_verification_digest TEXT CHECK(candidate_verification_digest IS NULL OR (length(candidate_verification_digest)=64 AND candidate_verification_digest NOT GLOB '*[^0-9a-f]*')),
  candidate_verified_at TEXT CHECK(candidate_verified_at IS NULL OR length(candidate_verified_at)=24),
  published_at TEXT CHECK(published_at IS NULL OR length(published_at)=24),
  CHECK(unknown_calls=0 AND in_flight_calls=0),
  CHECK(known_calls+unknown_calls+in_flight_calls+remaining_calls=provider_call_cap),
  CHECK((phase='slot_quarantined')=(candidate_resource_payload IS NULL)),
  CHECK((candidate_resource_payload IS NULL)=(candidate_worker_origin IS NULL)),
  CHECK((candidate_resource_payload IS NULL)=(candidate_control_origin IS NULL)),
  CHECK((candidate_resource_payload IS NULL)=(candidate_wss_path IS NULL)),
  CHECK((candidate_resource_payload IS NULL)=(candidate_lifecycle_authority_id IS NULL)),
  CHECK((candidate_resource_payload IS NULL)=(candidate_creation_receipt_id IS NULL)),
  CHECK((candidate_resource_payload IS NULL)=(candidate_credential_digest IS NULL)),
  CHECK((phase IN ('slot_quarantined','candidate_created'))=(candidate_clean_receipt_id IS NULL)),
  CHECK((candidate_clean_receipt_id IS NULL)=(candidate_verification_digest IS NULL)),
  CHECK((candidate_clean_receipt_id IS NULL)=(candidate_verified_at IS NULL)),
  CHECK((phase='published')=(published_at IS NOT NULL))
)`;

export const PLANNED_LOCAL_SLOT_UPGRADES_PROGRESS_SQL = `CREATE TRIGGER planned_local_slot_upgrades_progress BEFORE UPDATE ON planned_local_slot_upgrades
  WHEN (NEW.upgrade_id IS NOT OLD.upgrade_id OR NEW.run_id IS NOT OLD.run_id OR NEW.actor_id IS NOT OLD.actor_id OR NEW.group_id IS NOT OLD.group_id OR NEW.tenant_id IS NOT OLD.tenant_id OR NEW.owner_database_name IS NOT OLD.owner_database_name OR NEW.slot_id IS NOT OLD.slot_id OR NEW.old_resource_payload IS NOT OLD.old_resource_payload OR NEW.owner_root_path IS NOT OLD.owner_root_path OR NEW.journal_path IS NOT OLD.journal_path OR NEW.mode_marker_path IS NOT OLD.mode_marker_path OR NEW.old_worker_origin IS NOT OLD.old_worker_origin OR NEW.control_origin IS NOT OLD.control_origin OR NEW.old_wss_path IS NOT OLD.old_wss_path OR NEW.old_lifecycle_authority_id IS NOT OLD.old_lifecycle_authority_id OR NEW.old_clean_receipt_id IS NOT OLD.old_clean_receipt_id OR NEW.parent_session_id IS NOT OLD.parent_session_id OR NEW.old_credential_digest IS NOT OLD.old_credential_digest OR NEW.handoff_sha256 IS NOT OLD.handoff_sha256 OR NEW.claim_sha256 IS NOT OLD.claim_sha256 OR NEW.tls_ca_der_sha256 IS NOT OLD.tls_ca_der_sha256 OR NEW.control_tls_leaf_der_sha256 IS NOT OLD.control_tls_leaf_der_sha256 OR NEW.worker_tls_leaf_der_sha256 IS NOT OLD.worker_tls_leaf_der_sha256 OR NEW.journal_prefix_sha256 IS NOT OLD.journal_prefix_sha256 OR NEW.mode_marker_sha256 IS NOT OLD.mode_marker_sha256 OR NEW.historical_acceptance_bindings_sha256 IS NOT OLD.historical_acceptance_bindings_sha256 OR NEW.unresolved_batch_body_sha256 IS NOT OLD.unresolved_batch_body_sha256 OR NEW.unresolved_batch_evidence_sha256 IS NOT OLD.unresolved_batch_evidence_sha256 OR NEW.old_owner_registry_digest IS NOT OLD.old_owner_registry_digest OR NEW.new_owner_registry_digest IS NOT OLD.new_owner_registry_digest OR NEW.old_verified_at IS NOT OLD.old_verified_at OR NEW.parent_exit_code IS NOT OLD.parent_exit_code OR NEW.owner_close_completed IS NOT OLD.owner_close_completed OR NEW.owner_root_absent IS NOT OLD.owner_root_absent OR NEW.journal_device IS NOT OLD.journal_device OR NEW.journal_inode IS NOT OLD.journal_inode OR NEW.journal_byte_length IS NOT OLD.journal_byte_length OR NEW.known_calls IS NOT OLD.known_calls OR NEW.unknown_calls IS NOT OLD.unknown_calls OR NEW.in_flight_calls IS NOT OLD.in_flight_calls OR NEW.remaining_calls IS NOT OLD.remaining_calls OR NEW.provider_call_cap IS NOT OLD.provider_call_cap OR NEW.historical_acceptance_count IS NOT OLD.historical_acceptance_count OR NEW.historical_acceptance_ids_payload IS NOT OLD.historical_acceptance_ids_payload OR NEW.unresolved_batch_id IS NOT OLD.unresolved_batch_id OR NEW.created_at IS NOT OLD.created_at)
    OR NOT ((OLD.phase='slot_quarantined' AND NEW.phase='candidate_created')
      OR (OLD.phase='candidate_created' AND NEW.phase='candidate_verified')
      OR (OLD.phase='candidate_verified' AND NEW.phase='published'))
    OR (OLD.phase<>'slot_quarantined' AND (NEW.candidate_resource_payload IS NOT OLD.candidate_resource_payload OR NEW.candidate_worker_origin IS NOT OLD.candidate_worker_origin OR NEW.candidate_control_origin IS NOT OLD.candidate_control_origin OR NEW.candidate_wss_path IS NOT OLD.candidate_wss_path OR NEW.candidate_lifecycle_authority_id IS NOT OLD.candidate_lifecycle_authority_id OR NEW.candidate_creation_receipt_id IS NOT OLD.candidate_creation_receipt_id OR NEW.candidate_credential_digest IS NOT OLD.candidate_credential_digest))
    OR (OLD.phase='candidate_verified' AND (NEW.candidate_clean_receipt_id IS NOT OLD.candidate_clean_receipt_id OR NEW.candidate_verification_digest IS NOT OLD.candidate_verification_digest OR NEW.candidate_verified_at IS NOT OLD.candidate_verified_at))
  BEGIN SELECT RAISE(ABORT,'Planned local upgrade permits only exact monotonic publication'); END`;

export const controlPlannedLocalSlotUpgradesMigration: Migration = {
  async up(db: wr<Kysely<Record<string, unknown>>>): Promise<void> {
    await db
      .transaction()
      .execute(async (trx: wr<Transaction<Record<string, unknown>>>) => {
        const integrity = await sql`PRAGMA foreign_key_check`.execute(trx);
        if (integrity.rows.length !== 0)
          throw new Error(
            "Planned local upgrade requires valid control foreign keys",
          );
        await sql.raw(PLANNED_LOCAL_SLOT_UPGRADES_SQL).execute(trx);
        await sql.raw(PLANNED_LOCAL_SLOT_UPGRADES_PROGRESS_SQL).execute(trx);
      });
  },
  async down(db: wr<Kysely<Record<string, unknown>>>): Promise<void> {
    await db
      .transaction()
      .execute(async (trx: wr<Transaction<Record<string, unknown>>>) => {
        const captured = await sql<{
          captured: number;
        }>`SELECT EXISTS(SELECT 1 FROM planned_local_slot_upgrades) AS captured`.execute(
          trx,
        );
        if (captured.rows[0]?.captured !== 0)
          throw new Error("Cannot remove planned local upgrade history");
        await sql`DROP TABLE planned_local_slot_upgrades`.execute(trx);
      });
  },
};
