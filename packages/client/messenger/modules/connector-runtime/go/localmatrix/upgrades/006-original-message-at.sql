-- v6: Preserve qualified original WhatsApp message time; existing rows remain unknown.
ALTER TABLE local_event ADD COLUMN original_message_at TEXT;
