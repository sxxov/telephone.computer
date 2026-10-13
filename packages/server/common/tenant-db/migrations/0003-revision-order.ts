/**
 * Ordered source revisions (P2-13), expand-only (C114). `revision_order` is
 * the device's order of a message's revisions, recorded when an edit is
 * reported: the original is 0 (implied by its revision) and each edit higher.
 * A revision a commit lists before its edit report arrives has no order yet.
 *
 * The citation trigger now also refuses a revision when another current
 * revision of the message has a known, higher order, or when the cited one's
 * order is unknown and another current edit's is known: a late window that
 * read an older edit commits nothing, and its retry carries the message as
 * it is now. The original stays older than every edit, ordered or not.
 */
export const revisionOrderStatements: readonly string[] = [
  `ALTER TABLE source_messages ADD COLUMN revision_order INTEGER
    CHECK (revision_order IS NULL OR revision_order >= 0)`,
  `DROP TRIGGER memory_citations_current_source`,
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
                AND (cited.revision = 'original'
                  OR (other.revision <> 'original' AND other.revision_order IS NOT NULL
                    AND (cited.revision_order IS NULL
                      OR other.revision_order > cited.revision_order)))))))
    BEGIN SELECT RAISE(ABORT, 'tenant_source_changed'); END`,
];
