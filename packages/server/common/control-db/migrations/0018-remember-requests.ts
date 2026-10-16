import { sql, type Kysely, type Migration } from "kysely";

export const rememberRequestsMigration: Migration = {
  async up(db: Kysely<Record<string, unknown>>): Promise<void> {
    // A request to remember one message (P3-18, C127): ids and a status, never message text (C22). The owner
    // taps Remember this; the device's sync service uploads the message's window with a remember hint, and the
    // commit that stores the memory finishes the request with its id. `job_id` is the window job that carries
    // it, so a request whose job failed for good reads as failed without any hook on the job's failure paths.
    await sql`CREATE TABLE remember_requests (
      id TEXT NOT NULL PRIMARY KEY CHECK (length(id) BETWEEN 1 AND 128),
      user_id TEXT NOT NULL,
      chat_key TEXT NOT NULL CHECK (length(chat_key) = 64),
      source_message_id TEXT NOT NULL CHECK (length(source_message_id) BETWEEN 1 AND 256),
      status TEXT NOT NULL CHECK (status IN ('pending', 'processing', 'done', 'nothing_to_remember', 'failed')),
      job_id TEXT,
      memory_id TEXT,
      created_at INTEGER NOT NULL,
      finished_at INTEGER,
      CHECK ((status = 'done') = (memory_id IS NOT NULL)),
      CHECK ((status IN ('pending', 'processing')) = (finished_at IS NULL))
    )`.execute(db);
    // A message has at most one open request: asking again returns it.
    await sql`CREATE UNIQUE INDEX remember_requests_open
      ON remember_requests (user_id, chat_key, source_message_id)
      WHERE status IN ('pending', 'processing')`.execute(db);
    // The device reads its owner's requests that wait for a window, oldest first.
    await sql`CREATE INDEX remember_requests_pending
      ON remember_requests (user_id, created_at) WHERE status = 'pending'`.execute(
      db,
    );
  },
};
