-- A web push endpoint belongs to a chat app's account the phone has linked, which the product calls a linked account
-- (a user's own account is the one they sign in to): the table and its column say so. The rows stay as they are, and
-- SQLite carries the primary key and the cascade over to the new names.
ALTER TABLE push_logins RENAME TO push_linked_accounts;
ALTER TABLE push_linked_accounts RENAME COLUMN login TO linked_account;
