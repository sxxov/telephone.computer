-- v11: Keep only bounded upload replay metadata on the device
ALTER TABLE local_paid_prep_member ADD COLUMN upload_disposition TEXT CHECK (
  upload_disposition IN ('eligible','deferred_lineage','deferred_other_chat','deferred_provenance','deferred_removed','deferred_variant','deferred_invalid')
);

CREATE TABLE local_paid_upload_batch (
  batch_id TEXT PRIMARY KEY CHECK(length(batch_id)=64 AND batch_id NOT GLOB '*[^0-9a-f]*'),
  scope_id INTEGER NOT NULL,
  window_id INTEGER NOT NULL,
  subset_after INTEGER NOT NULL CHECK(subset_after>=0),
  subset_through INTEGER NOT NULL CHECK(subset_through>subset_after),
  encoder_version INTEGER NOT NULL CHECK(encoder_version=1),
  connection_generation TEXT NOT NULL CHECK(length(connection_generation)=48 AND connection_generation NOT GLOB '*[^0-9a-f]*'),
  session_id TEXT NOT NULL CHECK(length(CAST(session_id AS BLOB)) BETWEEN 1 AND 1024),
  reservation_id TEXT NOT NULL CHECK(length(CAST(reservation_id AS BLOB)) BETWEEN 1 AND 1024),
  worker_fence INTEGER NOT NULL CHECK(worker_fence BETWEEN 1 AND 9007199254740991),
  lease_id TEXT NOT NULL CHECK(length(CAST(lease_id AS BLOB)) BETWEEN 1 AND 1024),
  lease_generation INTEGER NOT NULL CHECK(lease_generation BETWEEN 0 AND 9007199254740991),
  body_sha256 TEXT NOT NULL CHECK(length(body_sha256)=64 AND body_sha256 NOT GLOB '*[^0-9a-f]*'),
  body_bytes INTEGER NOT NULL CHECK(body_bytes BETWEEN 1 AND 1048576),
  observation_count INTEGER NOT NULL CHECK(observation_count BETWEEN 1 AND 100),
  state TEXT NOT NULL CHECK(state IN ('pending','received','unreplayable')),
  FOREIGN KEY(scope_id,window_id) REFERENCES local_paid_prep_window(scope_id,window_id),
  UNIQUE(scope_id,window_id,subset_after,encoder_version,connection_generation,session_id,reservation_id,worker_fence,lease_id,lease_generation)
);
CREATE INDEX local_paid_upload_reservation ON local_paid_upload_batch(reservation_id);

CREATE TABLE local_paid_upload_member (
  batch_id TEXT NOT NULL REFERENCES local_paid_upload_batch(batch_id),
  sequence INTEGER NOT NULL CHECK(sequence>0),
  kind TEXT NOT NULL CHECK(kind='event'),
  event_id TEXT NOT NULL CHECK(length(CAST(event_id AS BLOB)) BETWEEN 1 AND 256),
  PRIMARY KEY(batch_id,sequence),
  UNIQUE(batch_id,kind,event_id)
);
