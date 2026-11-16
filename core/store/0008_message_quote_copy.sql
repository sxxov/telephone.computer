-- A reply's copy of the message it replies to, as the network carried it with the reply, for a reply whose target the
-- phone does not hold: WhatsApp draws a quote from this copy. The columns read as message's own: the copy's sender, as
-- sender is, whether the user's own login sent it, and its text and media as text and media_json hold them. All are
-- empty for a message that replies to none, or whose reply carried no copy.
ALTER TABLE message ADD COLUMN quote_sender TEXT NOT NULL DEFAULT '';

ALTER TABLE message ADD COLUMN quote_from_me INTEGER NOT NULL DEFAULT 0;

ALTER TABLE message ADD COLUMN quote_text TEXT NOT NULL DEFAULT '';

ALTER TABLE message ADD COLUMN quote_media_json TEXT NOT NULL DEFAULT '';
