-- v13: Bound owner-local context by exact source time (compatibility 13)
CREATE TABLE local_context_time_index (
    sequence INTEGER PRIMARY KEY REFERENCES local_event(sequence) ON DELETE CASCADE,
    network TEXT NOT NULL CHECK(network IN ('whatsapp','instagram','facebook_messenger')),
    account_id TEXT NOT NULL CHECK(length(CAST(account_id AS BLOB)) BETWEEN 1 AND 256 AND instr(account_id,char(0))=0),
    portal_id TEXT NOT NULL CHECK(length(CAST(portal_id AS BLOB)) BETWEEN 1 AND 256 AND instr(portal_id,char(0))=0),
    receiver_id TEXT NOT NULL CHECK(receiver_id=account_id),
    source_time_order TEXT,
    valid INTEGER NOT NULL CHECK(valid IN (0,1)),
    CHECK((valid=0 AND source_time_order IS NULL) OR
          (valid=1 AND typeof(source_time_order)='text' AND length(CAST(source_time_order AS BLOB))=30))
);
CREATE INDEX local_context_time_chat_order
    ON local_context_time_index(network,account_id,portal_id,receiver_id,valid,source_time_order,sequence);
CREATE TABLE local_context_time_index_progress (
    id INTEGER PRIMARY KEY CHECK(id=1),
    target_sequence INTEGER NOT NULL CHECK(target_sequence>=0),
    cursor_sequence INTEGER NOT NULL CHECK(cursor_sequence>=0 AND cursor_sequence<=target_sequence)
);
INSERT INTO local_context_time_index_progress(id,target_sequence,cursor_sequence)
    SELECT 1,COALESCE(MAX(sequence),0),0 FROM local_event;
