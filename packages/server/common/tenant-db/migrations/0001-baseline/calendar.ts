export const calendarStatements: readonly string[] = [
  `CREATE TABLE calendar_entries (
    id TEXT PRIMARY KEY NOT NULL,
    memory_id TEXT NOT NULL REFERENCES memories(id),
    previous_entry_id TEXT UNIQUE REFERENCES calendar_entries(id),
    chat_key TEXT NOT NULL,
    recorded_at INTEGER NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('date', 'instant', 'range', 'cancel')),
    from_at TEXT,
    to_at TEXT,
    from_date TEXT,
    to_date TEXT,
    time_zone TEXT,
    time_zone_source_ref_id TEXT REFERENCES source_messages(id),
    FOREIGN KEY (memory_id, time_zone_source_ref_id)
      REFERENCES memory_citations(memory_id, source_ref_id),
    CHECK (previous_entry_id IS NULL OR previous_entry_id <> id),
    CHECK (CASE kind
      WHEN 'date' THEN
        from_date IS NOT NULL AND to_date IS NOT NULL AND from_date < to_date
        AND from_at IS NULL AND to_at IS NULL AND time_zone IS NULL
        AND time_zone_source_ref_id IS NULL
      WHEN 'instant' THEN
        from_at IS NOT NULL AND to_at IS NOT NULL AND from_at = to_at
        AND from_date IS NULL AND to_date IS NULL
        AND time_zone IS NOT NULL AND time_zone_source_ref_id IS NOT NULL
      WHEN 'range' THEN
        from_at IS NOT NULL AND to_at IS NOT NULL AND from_at < to_at
        AND from_date IS NULL AND to_date IS NULL
        AND time_zone IS NOT NULL AND time_zone_source_ref_id IS NOT NULL
      WHEN 'cancel' THEN
        previous_entry_id IS NOT NULL
        AND from_at IS NULL AND to_at IS NULL AND from_date IS NULL AND to_date IS NULL
        AND time_zone IS NULL AND time_zone_source_ref_id IS NULL
      ELSE 0 END)
  )`,
  `CREATE INDEX calendar_entries_memory ON calendar_entries(memory_id, id)`,
  `CREATE INDEX calendar_entries_timed_window ON calendar_entries(chat_key, from_at, id)
    WHERE kind IN ('instant', 'range')`,
  `CREATE INDEX calendar_entries_date_window ON calendar_entries(chat_key, from_date, id)
    WHERE kind = 'date'`,
  `CREATE INDEX calendar_entries_history
    ON calendar_entries(chat_key, recorded_at DESC, id DESC)`,
  `CREATE TRIGGER calendar_entries_immutable BEFORE UPDATE ON calendar_entries
    BEGIN SELECT RAISE(ABORT, 'tenant_calendar_immutable'); END`,
];
