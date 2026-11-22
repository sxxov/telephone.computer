-- The outbox (RFC §5.4, §5.6): the sends from this device whose dispatch has begun and whose outcome the file does not
-- hold yet. A send claims its row here in the transaction that writes its pending message, before it is handed to the
-- network, and lets it go in the transaction that records the network's answer. A claim the file still holds when it
-- opens is a send the process died in the middle of, so whether the network has it is unknown (store.Open). C130's
-- pacing adds when a send may go next.
CREATE TABLE outbox (
  message_rowid INTEGER PRIMARY KEY REFERENCES message (rowid) ON DELETE CASCADE
) STRICT;
