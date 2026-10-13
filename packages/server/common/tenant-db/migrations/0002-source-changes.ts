/**
 * Source edits and deletes (target §4.3, P2-07), expand-only (C114): a
 * citation may name only a message's current revision. A commit batch whose
 * citation names a deleted revision, a revision of a message with a deleted
 * revision, a revision a later one replaced (`edited`), or the original
 * revision of a message that has a later one, aborts whole with
 * `tenant_source_changed`. So a window read before a delete or an edit
 * commits nothing, and its retry carries the message as it is now.
 */
export const sourceChangeStatements: readonly string[] = [
  `CREATE TRIGGER memory_citations_current_source BEFORE INSERT ON memory_citations
    WHEN NOT EXISTS (
      SELECT 1 FROM source_messages AS cited
      WHERE cited.id = NEW.source_ref_id AND cited.status = 'present'
        AND NOT EXISTS (
          SELECT 1 FROM source_messages AS other
          WHERE other.chat_key = cited.chat_key
            AND other.source_message_id = cited.source_message_id
            AND (other.status = 'deleted'
              OR (other.status = 'present' AND other.id <> cited.id
                AND cited.revision = 'original'))))
    BEGIN SELECT RAISE(ABORT, 'tenant_source_changed'); END`,
];
