-- v12: Bound owner-local chat context ranges by observation sequence
CREATE INDEX local_event_chat_sequence
    ON local_event(network, account_id, portal_id, receiver_id, sequence);
CREATE INDEX local_message_removal_chat_sequence
    ON local_message_removal(network, account_id, portal_id, receiver_id, sequence);
