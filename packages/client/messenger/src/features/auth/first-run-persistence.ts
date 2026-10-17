import type { SqliteConnection } from "../../db/sqlite";
import {
  isRecordedStep,
  joinSteps,
  parseSteps,
  type FirstRunRecord,
} from "./first-run-record";
import type { FirstRunPersistence } from "./first-run-store";

type Row = {
  owner_id: string;
  current_step: string;
  done_steps: string;
  name_draft: string;
  finished: number;
};

/** The first run's record in the app's local database (migration 6). */
export class SQLiteFirstRunPersistence implements FirstRunPersistence {
  readonly #db: SqliteConnection;
  readonly #now: () => number;

  constructor(db: SqliteConnection, now: () => number = Date.now) {
    this.#db = db;
    this.#now = now;
  }

  async load(origin: string): Promise<FirstRunRecord | null> {
    const row = await this.#db.getFirstAsync<Row>(
      `SELECT owner_id, current_step, done_steps, name_draft, finished
        FROM first_run_progress WHERE control_origin = ?`,
      origin,
    );
    // A step this app does not know is not trusted: the first run starts again.
    if (row === null || !isRecordedStep(row.current_step)) return null;
    return {
      owner: row.owner_id,
      currentStep: row.current_step,
      doneSteps: parseSteps(row.done_steps),
      nameDraft: row.name_draft,
      finished: row.finished === 1,
    };
  }

  async save(origin: string, record: r<FirstRunRecord>): Promise<void> {
    await this.#db.runAsync(
      `INSERT INTO first_run_progress
        (control_origin, owner_id, current_step, done_steps, name_draft, finished, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT (control_origin) DO UPDATE SET
          owner_id = excluded.owner_id, current_step = excluded.current_step,
          done_steps = excluded.done_steps, name_draft = excluded.name_draft,
          finished = excluded.finished, updated_at = excluded.updated_at`,
      origin,
      record.owner,
      record.currentStep,
      joinSteps(record.doneSteps),
      record.nameDraft,
      record.finished ? 1 : 0,
      this.#now(),
    );
  }
}
