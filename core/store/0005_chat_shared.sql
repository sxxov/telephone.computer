-- Whether a chat is a conversation every member's login shares: its portal has no receiver (bridgev2's
-- PortalKey.Receiver is ''), as the network's connector decides and the Matrix side found it when it made the chat's
-- room. It is the one source of the shared bit that shared/chatkey.CanonicalID takes; no client sends it.
ALTER TABLE chat ADD COLUMN shared INTEGER NOT NULL DEFAULT 0;
