-- v24: Bind a Messenger or Instagram send to its echo by the source's message id (M15)
-- A WhatsApp send is bound by the id it chose (source_transaction_id). Messenger
-- and Instagram name a message only after they accept it, and answer with its
-- id, which the echo carries too. The id is kept beside the command, so the
-- echo binds whichever of the answer and the echo arrives first.
ALTER TABLE local_send_outbox ADD COLUMN source_message_id TEXT;
CREATE UNIQUE INDEX local_send_source_message ON local_send_outbox(network, account_id, source_message_id)
    WHERE source_message_id IS NOT NULL;
