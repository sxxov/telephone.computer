CREATE TABLE scratch_worker_activation (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  tenant_id TEXT NOT NULL REFERENCES scratch_reservation(tenant_id),
  worker_fence INTEGER NOT NULL CHECK (worker_fence > 0),
  activation_payload TEXT NOT NULL
);

CREATE TABLE scratch_lease_operations (
  operation_id TEXT PRIMARY KEY,
  reservation_id TEXT NOT NULL,
  scope_payload TEXT NOT NULL,
  worker_fence INTEGER NOT NULL CHECK (worker_fence > 0),
  lease_id TEXT NOT NULL UNIQUE,
  generation INTEGER NOT NULL CHECK (generation > 0),
  expires_at_ms INTEGER NOT NULL,
  acquired_at_ms INTEGER NOT NULL
);

CREATE TABLE scratch_stage_claims (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  batch_id TEXT NOT NULL,
  reservation_id TEXT NOT NULL,
  grant_id TEXT NOT NULL,
  socket_id TEXT NOT NULL,
  admission_payload TEXT NOT NULL,
  batch_declaration_payload TEXT NOT NULL,
  body_sha256 TEXT NOT NULL CHECK (length(body_sha256) = 64),
  body_bytes INTEGER NOT NULL CHECK (body_bytes BETWEEN 1 AND 1048576),
  observation_count INTEGER NOT NULL CHECK (observation_count BETWEEN 1 AND 100),
  deadline_monotonic_ms REAL NOT NULL,
  staged_at_ms INTEGER NOT NULL,
  FOREIGN KEY (tenant_id, batch_id) REFERENCES admitted_batches(tenant_id, batch_id)
);
CREATE INDEX scratch_stage_claims_batch ON scratch_stage_claims(tenant_id, batch_id);

CREATE TRIGGER scratch_lease_operations_immutable BEFORE UPDATE ON scratch_lease_operations
BEGIN SELECT RAISE(ABORT, 'Scratch lease operations are immutable'); END;
CREATE TRIGGER scratch_stage_claims_immutable BEFORE UPDATE ON scratch_stage_claims
BEGIN SELECT RAISE(ABORT, 'Scratch stage claims are immutable'); END;
CREATE TRIGGER scratch_worker_activation_immutable BEFORE UPDATE ON scratch_worker_activation
BEGIN SELECT RAISE(ABORT, 'Scratch activation is immutable'); END;
