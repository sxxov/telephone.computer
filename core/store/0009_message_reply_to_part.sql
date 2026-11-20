-- The part of reply_to's message that a reply quotes, where its network names one (bridgev2's
-- MessageOptionalPartID.PartID). NULL for a reply that names no part, which quotes the message's first part, as
-- bridgev2's GetFirstOrSpecificPartByID finds it, and for a message that replies to none. An empty part id is a part.
ALTER TABLE message ADD COLUMN reply_to_part TEXT;
