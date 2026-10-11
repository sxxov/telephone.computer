import { sql } from "kysely";

export const workersStatements = [
  sql`CREATE TABLE upload_locks (
    tenant_id TEXT NOT NULL,
    chat_key TEXT NOT NULL,
    device_id TEXT NOT NULL,
    generation INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    PRIMARY KEY (tenant_id, chat_key)
  )`,
  sql`CREATE TABLE worker_machines (
    machine_id TEXT NOT NULL PRIMARY KEY,
    state TEXT NOT NULL CHECK (state IN (
      'creating', 'idle', 'assigned', 'running', 'dirty', 'destroyed'
    )),
    job_id TEXT,
    image_digest TEXT NOT NULL,
    recreated_at INTEGER,
    created_at INTEGER NOT NULL,
    destroyed_at INTEGER
  )`,
];
