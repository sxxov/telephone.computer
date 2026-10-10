PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS scratch_reservation (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  tenant_id TEXT NOT NULL UNIQUE,
  worker_fence INTEGER NOT NULL CHECK (worker_fence >= 0),
  state TEXT NOT NULL CHECK (state IN ('active', 'terminal'))
);

CREATE TABLE IF NOT EXISTS chat_upload_leases (
  tenant_id TEXT NOT NULL REFERENCES scratch_reservation(tenant_id),
  network TEXT NOT NULL,
  account_id TEXT NOT NULL,
  realm_id TEXT NOT NULL,
  conversation_id TEXT NOT NULL,
  device_id TEXT NOT NULL,
  session_id TEXT NOT NULL,
  lease_id TEXT NOT NULL,
  generation INTEGER NOT NULL CHECK (generation > 0),
  worker_fence INTEGER NOT NULL CHECK (worker_fence >= 0),
  expires_at_ms INTEGER NOT NULL,
  PRIMARY KEY (tenant_id, network, account_id, realm_id, conversation_id)
);

CREATE TABLE IF NOT EXISTS admitted_batches (
  tenant_id TEXT NOT NULL REFERENCES scratch_reservation(tenant_id),
  batch_id TEXT NOT NULL,
  network TEXT NOT NULL,
  account_id TEXT NOT NULL,
  realm_id TEXT NOT NULL,
  conversation_id TEXT NOT NULL,
  worker_fence INTEGER NOT NULL,
  lease_id TEXT NOT NULL,
  generation INTEGER NOT NULL,
  declared_bytes INTEGER NOT NULL,
  PRIMARY KEY (tenant_id, batch_id)
);
