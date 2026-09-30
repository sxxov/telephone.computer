DROP TABLE staged_batch_manifests;
DROP TABLE staged_batch_payloads;

CREATE TABLE staged_batch_payloads (
  tenant_id TEXT NOT NULL,
  batch_id TEXT NOT NULL,
  connection_id TEXT NOT NULL CHECK (length(connection_id) BETWEEN 1 AND 256),
  connection_generation TEXT NOT NULL CHECK (length(connection_generation) BETWEEN 1 AND 256),
  raw_body BLOB NOT NULL,
  byte_length INTEGER NOT NULL CHECK (byte_length BETWEEN 1 AND 1048576),
  observation_count INTEGER NOT NULL CHECK (observation_count BETWEEN 1 AND 100),
  CHECK (length(raw_body) = byte_length),
  PRIMARY KEY (tenant_id, batch_id),
  FOREIGN KEY (tenant_id, batch_id)
    REFERENCES admitted_batches (tenant_id, batch_id) ON DELETE CASCADE
);

CREATE TABLE staged_batch_manifests (
  tenant_id TEXT NOT NULL,
  batch_id TEXT NOT NULL,
  chunk_index INTEGER NOT NULL CHECK (chunk_index BETWEEN 0 AND 99),
  partition_day TEXT,
  day_basis TEXT NOT NULL CHECK (day_basis IN ('qualified_original', 'provisional_source_timestamp', 'unresolved')),
  timezone TEXT NOT NULL CHECK (length(timezone) BETWEEN 1 AND 64),
  first_index INTEGER NOT NULL CHECK (first_index BETWEEN 0 AND 99),
  observation_count INTEGER NOT NULL CHECK (observation_count BETWEEN 1 AND 100),
  observed_bytes INTEGER NOT NULL CHECK (observed_bytes BETWEEN 1 AND 1048576),
  state TEXT NOT NULL CHECK (state = 'awaiting_normalization'),
  CHECK (
    (day_basis = 'unresolved' AND partition_day IS NULL) OR
    (day_basis IN ('qualified_original', 'provisional_source_timestamp') AND partition_day IS NOT NULL AND length(partition_day) = 10)
  ),
  PRIMARY KEY (tenant_id, batch_id, chunk_index),
  FOREIGN KEY (tenant_id, batch_id)
    REFERENCES admitted_batches (tenant_id, batch_id) ON DELETE CASCADE
);
