-- v3: Distinguish a never-dispatched command from an uncertain external attempt
ALTER TABLE local_send_outbox
	ADD COLUMN dispatch_started INTEGER NOT NULL DEFAULT 0 CHECK (dispatch_started IN (0, 1));
