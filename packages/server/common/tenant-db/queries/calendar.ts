import { insertRows, type TenantStatement } from "./statements";

/** One calendar row; the table's CHECKs enforce which fields each kind carries (C84, C86, C87). */
export type CalendarRow = {
  id: string;
  memoryId: string;
  previousEntryId: string | null;
  chatKey: string;
  recordedAt: number;
  kind: "date" | "instant" | "range" | "cancel";
  fromAt: string | null;
  toAt: string | null;
  fromDate: string | null;
  toDate: string | null;
  timeZone: string | null;
  timeZoneSourceRefId: string | null;
};

/** Appends calendar history in the memory's commit batch; entries are immutable. */
export function insertCalendarEntries(
  entries: readonly r<CalendarRow>[],
): TenantStatement[] {
  return insertRows(
    `INSERT INTO calendar_entries (id, memory_id, previous_entry_id, chat_key, recorded_at,
      kind, from_at, to_at, from_date, to_date, time_zone, time_zone_source_ref_id)`,
    entries.map((entry) => [
      entry.id,
      entry.memoryId,
      entry.previousEntryId,
      entry.chatKey,
      entry.recordedAt,
      entry.kind,
      entry.fromAt,
      entry.toAt,
      entry.fromDate,
      entry.toDate,
      entry.timeZone,
      entry.timeZoneSourceRefId,
    ]),
  );
}
