-- The user's own messages by the message each replies to. Whether the user replied to a flagged message decides whether
-- it still needs options, and an open timeline asks that of its window's flagged messages on every read, so the
-- question finds the user's replies to one message without walking the chat.
CREATE INDEX message_reply ON message (chat_id, reply_to) WHERE from_me;
