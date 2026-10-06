-- v16: Bind durable sends to source observations and bounded recovery (compatibility 16)
ALTER TABLE local_send_outbox ADD COLUMN send_link_epoch TEXT
    CHECK (send_link_epoch IS NULL OR (length(send_link_epoch)=48 AND send_link_epoch NOT GLOB '*[^0-9a-f]*'));
ALTER TABLE local_send_outbox ADD COLUMN echo_event_id TEXT REFERENCES local_event(event_id);
ALTER TABLE local_send_outbox ADD COLUMN send_sequence INTEGER NOT NULL DEFAULT 0 CHECK (send_sequence>=0);
UPDATE local_send_outbox SET send_sequence=CASE WHEN rowid>0 THEN rowid ELSE -1 END;
CREATE UNIQUE INDEX local_send_sequence_unique ON local_send_outbox(send_sequence);
CREATE INDEX local_send_chat_page ON local_send_outbox(network,account_id,json_extract(payload,'$.PortalID'),send_sequence DESC);
CREATE TABLE local_send_cursor (
    singleton INTEGER PRIMARY KEY CHECK (singleton=1),
    sequence INTEGER NOT NULL CHECK (sequence>=0)
);
INSERT INTO local_send_cursor(singleton,sequence) SELECT 1,COALESCE(MAX(send_sequence),0) FROM local_send_outbox;
CREATE TRIGGER local_send_positive_sequence BEFORE INSERT ON local_send_outbox
WHEN NEW.send_sequence<=0 BEGIN SELECT RAISE(ABORT,'send ordinal must be positive'); END;
