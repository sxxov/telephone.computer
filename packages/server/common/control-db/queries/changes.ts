import type {
  ChangeKind,
  ChangesPage,
  ChangesResult,
} from "@common/contracts/http/changes";
import { sql, type RawBuilder } from "kysely";
import type { ControlDb } from "../client";

/** The statement just before a change's feed statements changed rows: the change happened. */
export const CHANGED = sql<boolean>`changes() > 0`;

type ChangeWrite = {
  kind: ChangeKind;
  /** Rows of `(user_id, subject_id)`: who gets an entry, and the group or device it names. */
  recipients: RawBuilder<unknown>;
  /** Whether the change happened, read inside the change's batch. */
  when: RawBuilder<boolean>;
  now: number;
};

/**
 * The statements that record a change in each recipient's change feed (C120),
 * for the change's own batch, so an entry exists exactly when its change
 * committed. A recipient's entry for the key (kind and subject) takes the
 * next position after its feed's head and replaces the older entry for the
 * key, so a burst coalesces to one; the second statement moves the heads.
 * The control DB runs one write transaction at a time, so positions follow
 * commit order and a reader never sees a later position before an earlier
 * one. One statement each, for any number of recipients (AP-05, C19).
 */
export function changeStatements(
  write: r<ChangeWrite>,
): readonly RawBuilder<unknown>[] {
  return [
    sql`INSERT INTO change_entries (user_id, kind, subject_id, seq, created_at)
      SELECT recipient.user_id, ${write.kind}, recipient.subject_id,
        coalesce(feed.head_seq, 0) + row_number() OVER (
          PARTITION BY recipient.user_id ORDER BY recipient.subject_id),
        ${write.now}
      FROM (SELECT DISTINCT user_id, subject_id FROM (${write.recipients})) AS recipient
      LEFT JOIN change_feeds AS feed ON feed.user_id = recipient.user_id
      WHERE ${write.when}
      ON CONFLICT (user_id, kind, subject_id) DO UPDATE
        SET seq = excluded.seq, created_at = excluded.created_at`,
    sql`INSERT INTO change_feeds (user_id, head_seq)
      SELECT user_id, max(seq) FROM change_entries
      WHERE user_id IN (SELECT user_id FROM (${write.recipients}))
      GROUP BY user_id
      ON CONFLICT (user_id) DO UPDATE SET head_seq = excluded.head_seq
        WHERE excluded.head_seq > change_feeds.head_seq`,
  ];
}

/**
 * A group's members, each getting an entry naming the group, and `departed`
 * too when a change removed that member from it.
 */
export function groupRecipients(
  groupId: string | r<RawBuilder<string>>,
  departed?: string,
): RawBuilder<unknown> {
  const members = sql`SELECT tenant_id AS user_id, group_id AS subject_id
    FROM group_members WHERE group_id = ${groupId}`;
  return departed === undefined
    ? members
    : sql`${members} UNION SELECT ${departed}, ${groupId}`;
}

/**
 * The entries a finished clear of a chat's memories writes (P3-23, C120), for the job's completing batch, so
 * they exist exactly when the clear's last batch committed: the chat's owner gets `chat_memories` naming the
 * chat, and every other member who reads that chat's memories through a Space gets `group_memories` naming the
 * Space, never the owner's chat (a member's chats are not named to others, C17). The members are the ones
 * the memory reads authorize: the Space is active, entitled and not deleted, the owner is its member, and the
 * chat is assigned to it, directly or by the owner's Select All. Four statements for any number of members
 * (AP-05, C19).
 */
export function memoriesClearedStatements(
  cleared: r<{ tenantId: string; chatKey: string; now: number }>,
): readonly RawBuilder<unknown>[] {
  const { tenantId, chatKey, now } = cleared;
  return [
    ...changeStatements({
      kind: "chat_memories",
      recipients: sql`SELECT ${tenantId} AS user_id, ${chatKey} AS subject_id`,
      when: sql<boolean>`1`,
      now,
    }),
    ...changeStatements({
      kind: "group_memories",
      recipients: sql`SELECT member.tenant_id AS user_id, shared.id AS subject_id
        FROM group_assignments AS assignment
        JOIN groups AS shared ON shared.id = assignment.group_id
          AND shared.status = 'active' AND shared.deleted_at IS NULL
        JOIN entitlements ON entitlements.group_id = shared.id AND entitlements.active = 1
        JOIN group_members AS owner ON owner.group_id = shared.id
          AND owner.tenant_id = assignment.owner_tenant_id
        JOIN group_members AS member ON member.group_id = shared.id
          AND member.tenant_id <> assignment.owner_tenant_id
        WHERE assignment.owner_tenant_id = ${tenantId}
          AND (assignment.mode = 'select_all' OR assignment.chat_key = ${chatKey})`,
      when: sql<boolean>`1`,
      now,
    }),
  ];
}

type FeedRow = {
  head_seq: number | null;
  swept_through: number | null;
  seq: number | null;
  kind: ChangeKind | null;
  subject_id: string | null;
};
type ChangesRead = Exclude<ChangesResult, { kind: "unauthenticated" }>;

/** The field that names the subject, by kind: a device, one of the reader's own chats, or a group. */
function entryOf(kind: ChangeKind, subjectId: string) {
  switch (kind) {
    case "device_revoked":
      return { kind, deviceId: subjectId };
    case "chat_memories":
      return { kind, chatKey: subjectId };
    case "group_chats":
    case "group_entitlement":
    case "group_usage":
    case "group_members":
    case "group_memories":
      return { kind, groupId: subjectId };
  }
}

/**
 * One page of a user's change feed after `page.after`, read in one statement
 * so the head and the entries come from one snapshot. A missing cursor, one
 * the retention sweep passed, or one beyond the head (another feed's) answers
 * `reset` at the head.
 */
export async function readChanges(
  control: ControlDb,
  userId: string,
  page: r<ChangesPage>,
): Promise<ChangesRead> {
  const after = page.after ?? Number.MAX_SAFE_INTEGER;
  const rows = (
    await sql<FeedRow>`SELECT feed.head_seq, feed.swept_through,
        entry.seq, entry.kind, entry.subject_id
      FROM (SELECT ${userId} AS user_id) AS reader
      LEFT JOIN change_feeds AS feed ON feed.user_id = reader.user_id
      LEFT JOIN change_entries AS entry
        ON entry.user_id = reader.user_id AND entry.seq > ${after}
      ORDER BY entry.seq LIMIT ${page.limit + 1}`.execute(control.db)
  ).rows;
  const head = rows[0]?.head_seq ?? 0;
  const swept = rows[0]?.swept_through ?? 0;
  if (page.after === undefined || page.after < swept || page.after > head)
    return { kind: "reset", cursor: String(head) };
  const entries = rows.flatMap((row) =>
    row.seq === null || row.kind === null || row.subject_id === null
      ? []
      : [{ seq: row.seq, entry: entryOf(row.kind, row.subject_id) }],
  );
  const more = entries.length > page.limit;
  const items = entries.slice(0, page.limit);
  return {
    kind: "changes",
    items: items.map((item) => item.entry),
    cursor: String(more ? items.at(-1)!.seq : head),
    more,
  };
}

/**
 * Deletes up to `limit` entries written before `before`, oldest first, and
 * records the last position removed from each feed in the same batch, so a
 * reader behind it gets `reset`. Later sweeps continue; a read that finds
 * nothing due takes no write lock.
 */
export async function sweepChanges(
  control: ControlDb,
  sweep: r<{ before: number; limit: number }>,
  signal: AbortSignal,
): Promise<number> {
  signal.throwIfAborted();
  const due = await control.db
    .selectFrom("change_entries")
    .select("seq")
    .where("created_at", "<", sweep.before)
    .limit(1)
    .executeTakeFirst();
  if (due === undefined) return 0;
  // created_at then rowid is a total order, so both statements take the same rows.
  const oldest = sql`SELECT rowid FROM change_entries WHERE created_at < ${sweep.before}
    ORDER BY created_at, rowid LIMIT ${sweep.limit}`;
  const results = await control.withWriteRetry(
    () =>
      control.batch([
        sql`UPDATE change_feeds SET swept_through = max(swept_through, (
            SELECT max(seq) FROM change_entries
            WHERE rowid IN (${oldest}) AND user_id = change_feeds.user_id))
          WHERE user_id IN (SELECT user_id FROM change_entries WHERE rowid IN (${oldest}))`,
        sql`DELETE FROM change_entries WHERE rowid IN (${oldest})`,
      ]),
    signal,
  );
  return results[1]!.rowsAffected;
}
