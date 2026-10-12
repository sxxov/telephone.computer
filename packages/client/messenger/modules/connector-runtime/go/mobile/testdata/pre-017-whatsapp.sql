PRAGMA foreign_keys=OFF;
BEGIN TRANSACTION;
CREATE TABLE local_event (
			sequence INTEGER PRIMARY KEY AUTOINCREMENT,
			event_id TEXT NOT NULL UNIQUE,
			network TEXT NOT NULL,
			account_id TEXT NOT NULL,
			portal_id TEXT NOT NULL,
			receiver_id TEXT NOT NULL,
			message_id TEXT NOT NULL,
			part_id TEXT NOT NULL,
			revision_id TEXT NOT NULL,
			sender_id TEXT NOT NULL,
			source_time TEXT NOT NULL,
			text TEXT NOT NULL,
			reply_to_id TEXT NOT NULL,
			reply_to_part_id TEXT,
			media_handle TEXT NOT NULL, observed_at TEXT, original_message_at TEXT, link_epoch TEXT,
			UNIQUE (network, account_id, portal_id, receiver_id, message_id, part_id, revision_id)
		);
INSERT INTO local_event VALUES(1,'$08ec3585572108f63334106393cac82eb217a45087733fea0a2e36ab3861c5ed:telephone.local','whatsapp','60123456789','60111111111@s.whatsapp.net','60123456789','60111111111@s.whatsapp.net:60111111111@s.whatsapp.net:3EB0AAAA000000000001','','0','60111111111','2026-10-01T08:00:00Z','hello','',NULL,'mxc://telephone.local/eba0016228fec9d5bc4117efa83ab1e7e4138c29864825c2','2026-10-12T12:38:05.065457Z',NULL,'746b2b7f0506b9b6d788667e0b2e32c2d162e8a4874ed99e');
INSERT INTO local_event VALUES(2,'$8591d93c0c74ea5e177736f81e55b84e4d732c888c5dc346510746752a3ca393:telephone.local','whatsapp','60123456789','60111111111@s.whatsapp.net','60123456789','60111111111@s.whatsapp.net:60111111111@s.whatsapp.net:3EB0AAAA000000000002','','0','60111111111','2026-10-01T08:01:00Z','reply','60111111111@s.whatsapp.net:60111111111@s.whatsapp.net:3EB0AAAA000000000001',NULL,'','2026-10-12T12:38:05.065872Z',NULL,'746b2b7f0506b9b6d788667e0b2e32c2d162e8a4874ed99e');
INSERT INTO local_event VALUES(3,'$f30610223fa9b88172fcb303a3e350bcbfe6410014788f334a84badf8b03c734:telephone.local','whatsapp','60123456789','60111111111@s.whatsapp.net','60123456789','60111111111@s.whatsapp.net:60111111111@s.whatsapp.net:3EB0AAAA000000000003','','0','60111111111','2026-10-01T08:02:00Z','','',NULL,'','2026-10-12T12:38:05.06618Z',NULL,'746b2b7f0506b9b6d788667e0b2e32c2d162e8a4874ed99e');
INSERT INTO local_event VALUES(4,'$01f1e2edbbe9d10668d5f6db8a945cb1999b2d43428680b47a3c704e224ed8ad:telephone.local','whatsapp','60123456789','60111111111@s.whatsapp.net','60123456789','60111111111@s.whatsapp.net:60123456789@s.whatsapp.net:3EB0OWN0000000000001','','0','60123456789','2026-10-01T08:03:00Z','mine','',NULL,'','2026-10-12T12:38:05.066574Z',NULL,'746b2b7f0506b9b6d788667e0b2e32c2d162e8a4874ed99e');
CREATE TABLE local_room (
			room_id TEXT PRIMARY KEY,
			name TEXT NOT NULL,
			topic TEXT NOT NULL,
			is_direct INTEGER NOT NULL,
			mute_until TEXT NOT NULL DEFAULT '',
			read_event_id TEXT NOT NULL DEFAULT '',
			unread INTEGER NOT NULL DEFAULT 0
		);
INSERT INTO local_room VALUES('!88490c63e01898b11b62b0d8b81e01a9414bc77ae8301c73de7b61d6515de8cc:telephone.local','Alice','',1,'','$8591d93c0c74ea5e177736f81e55b84e4d732c888c5dc346510746752a3ca393:telephone.local',0);
CREATE TABLE local_room_state (
			room_id TEXT NOT NULL REFERENCES local_room(room_id) ON DELETE CASCADE,
			event_type TEXT NOT NULL,
			state_key TEXT NOT NULL,
			event_id TEXT NOT NULL UNIQUE,
			content TEXT NOT NULL,
			source_time TEXT NOT NULL,
			PRIMARY KEY (room_id, event_type, state_key)
		);
INSERT INTO local_room_state VALUES('!88490c63e01898b11b62b0d8b81e01a9414bc77ae8301c73de7b61d6515de8cc:telephone.local','m.bridge','','$f64c8dc660e1e1c976ddce52fd1387841e3813c7f3076372bcafb6925eb50b95:telephone.local','{"VeryRaw":null,"Raw":null,"Parsed":{"bridgebot":"@bot:telephone.local","creator":"@bot:telephone.local","protocol":{"id":""},"channel":{"id":""}}}','2026-10-12T12:38:05.065242Z');
INSERT INTO local_room_state VALUES('!88490c63e01898b11b62b0d8b81e01a9414bc77ae8301c73de7b61d6515de8cc:telephone.local','m.room.power_levels','','$d804124593e0eeff45ce80173d47291cce30309a2b23031059e3040f75dcff46:telephone.local','{"users":{"@ghost_NjAxMTExMTExMTE:telephone.local":50,"@owner:telephone.local":100}}','2026-10-12T12:38:05.065267Z');
INSERT INTO local_room_state VALUES('!88490c63e01898b11b62b0d8b81e01a9414bc77ae8301c73de7b61d6515de8cc:telephone.local','m.room.avatar','','$d3e296483b4d0411cec93c7eb444c7846fb1cd932c9af0c3121113ee0b1adad1:telephone.local','{"url":"mxc://telephone.local/8177612f72e15c6528d81fe2d8e99f8f9e51341b00de48c4"}','2026-10-01T00:00:00Z');
CREATE TABLE local_room_member (
			room_id TEXT NOT NULL REFERENCES local_room(room_id) ON DELETE CASCADE,
			user_id TEXT NOT NULL,
			membership TEXT NOT NULL,
			PRIMARY KEY (room_id, user_id)
		);
INSERT INTO local_room_member VALUES('!88490c63e01898b11b62b0d8b81e01a9414bc77ae8301c73de7b61d6515de8cc:telephone.local','@bot:telephone.local','join');
INSERT INTO local_room_member VALUES('!88490c63e01898b11b62b0d8b81e01a9414bc77ae8301c73de7b61d6515de8cc:telephone.local','@ghost_NjAxMTExMTExMTE:telephone.local','invite');
INSERT INTO local_room_member VALUES('!88490c63e01898b11b62b0d8b81e01a9414bc77ae8301c73de7b61d6515de8cc:telephone.local','@owner:telephone.local','invite');
CREATE TABLE local_room_tag (
			room_id TEXT NOT NULL REFERENCES local_room(room_id) ON DELETE CASCADE,
			tag TEXT NOT NULL,
			PRIMARY KEY (room_id, tag)
		);
INSERT INTO local_room_tag VALUES('!88490c63e01898b11b62b0d8b81e01a9414bc77ae8301c73de7b61d6515de8cc:telephone.local','m.favourite');
CREATE TABLE local_profile (
			user_id TEXT PRIMARY KEY,
			display_name TEXT NOT NULL DEFAULT '',
			avatar_uri TEXT NOT NULL DEFAULT ''
		);
INSERT INTO local_profile VALUES('@ghost_NjAxMTExMTExMTE:telephone.local','Alice','mxc://telephone.local/8177612f72e15c6528d81fe2d8e99f8f9e51341b00de48c4');
INSERT INTO local_profile VALUES('@ghost_NjAxMjM0NTY3ODk:telephone.local','Owner','mxc://telephone.local/8177612f72e15c6528d81fe2d8e99f8f9e51341b00de48c4');
CREATE TABLE local_status (
			sequence INTEGER PRIMARY KEY AUTOINCREMENT,
			kind TEXT NOT NULL,
			reference_id TEXT NOT NULL,
			state TEXT NOT NULL,
			error_code TEXT NOT NULL
		);
INSERT INTO local_status VALUES(1,'bridge','','UNCONFIGURED','');
CREATE TABLE local_media (
			handle TEXT PRIMARY KEY,
			media_id BLOB,
			file_path TEXT NOT NULL DEFAULT '',
			byte_size INTEGER NOT NULL DEFAULT 0
		);
INSERT INTO local_media VALUES('8177612f72e15c6528d81fe2d8e99f8f9e51341b00de48c4',X'6176617461722d6d65646961','',0);
INSERT INTO local_media VALUES('eba0016228fec9d5bc4117efa83ab1e7e4138c29864825c2',X'6d6573736167652d6d65646961','',0);
CREATE TABLE local_identity (
			singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
			connection_id TEXT NOT NULL UNIQUE
		);
INSERT INTO local_identity VALUES(1,'a1356192c1d571fc8392ca77e36003c59bf2f61681a21202');
CREATE TABLE local_send_outbox (
			network TEXT NOT NULL,
			account_id TEXT NOT NULL,
			command_id TEXT NOT NULL,
			payload TEXT NOT NULL,
			source_transaction_id TEXT NOT NULL,
			event_id TEXT NOT NULL,
			status TEXT NOT NULL CHECK (status IN (
				'queued', 'source_confirmed', 'retryable_failure',
				'permanent_failure', 'outcome_unknown'
			)),
			created_at TEXT NOT NULL,
			updated_at TEXT NOT NULL, dispatch_started INTEGER NOT NULL DEFAULT 0 CHECK (dispatch_started IN (0, 1)), send_link_epoch TEXT
    CHECK (send_link_epoch IS NULL OR (length(send_link_epoch)=48 AND send_link_epoch NOT GLOB '*[^0-9a-f]*')), echo_event_id TEXT REFERENCES local_event(event_id), send_sequence INTEGER NOT NULL DEFAULT 0 CHECK (send_sequence>=0),
			PRIMARY KEY (account_id, command_id),
			UNIQUE (network, account_id, source_transaction_id),
			UNIQUE (network, account_id, event_id)
		);
INSERT INTO local_send_outbox VALUES('whatsapp','60123456789','command-0001','{"Network":"whatsapp","AccountID":"60123456789","CommandID":"command-0001","PortalID":"60111111111@s.whatsapp.net","Text":"outgoing","ReplyToMessageID":"","ReplyToPartID":null}','3EB0C0FFEE0000000000AB','~txn:network:3EB0C0FFEE0000000000AB','queued','2026-10-12T12:38:05.067932Z','2026-10-12T12:38:05.067932Z',0,'746b2b7f0506b9b6d788667e0b2e32c2d162e8a4874ed99e','$01f1e2edbbe9d10668d5f6db8a945cb1999b2d43428680b47a3c704e224ed8ad:telephone.local',1);
CREATE TABLE local_schema_version (version INTEGER, compat INTEGER);
INSERT INTO local_schema_version VALUES(16,16);
CREATE TABLE local_history_checkpoint (
	network TEXT NOT NULL,
	account_id TEXT NOT NULL,
	portal_id TEXT NOT NULL,
	checkpoint_generation INTEGER NOT NULL DEFAULT 0 CHECK (checkpoint_generation >= 0),
	source_cursor TEXT,
	source_anchor TEXT,
	availability TEXT NOT NULL CHECK (availability IN ('unknown', 'more_available', 'source_exhausted', 'source_limited')),
	updated_at TEXT NOT NULL,
	PRIMARY KEY (network, account_id, portal_id)
);
CREATE TABLE local_history_request (
	network TEXT NOT NULL,
	account_id TEXT NOT NULL,
	portal_id TEXT NOT NULL,
	request_id TEXT NOT NULL,
	payload TEXT NOT NULL,
	expected_checkpoint INTEGER NOT NULL CHECK (expected_checkpoint >= 0),
	max_messages INTEGER NOT NULL CHECK (max_messages BETWEEN 1 AND 100),
	status TEXT NOT NULL CHECK (status IN ('queued', 'running', 'waiting_for_source', 'cancelled', 'interrupted', 'failed')),
	created_at TEXT NOT NULL,
	updated_at TEXT NOT NULL,
	PRIMARY KEY (network, account_id, portal_id, request_id),
	FOREIGN KEY (network, account_id, portal_id)
		REFERENCES local_history_checkpoint (network, account_id, portal_id)
);
CREATE TABLE local_source_evidence (
	event_id TEXT PRIMARY KEY REFERENCES local_event(event_id) ON DELETE CASCADE,
	family TEXT NOT NULL CHECK (family = 'messenger_ls_edit'),
	token TEXT NOT NULL CHECK (length(token) BETWEEN 1 AND 19)
);
CREATE TABLE local_history_page_expectation (
	network TEXT NOT NULL,
	account_id TEXT NOT NULL,
	portal_id TEXT NOT NULL,
	request_id TEXT NOT NULL,
	body TEXT NOT NULL CHECK (length(body) <= 65536),
	created_at TEXT NOT NULL,
	PRIMARY KEY (network, account_id, portal_id, request_id),
	FOREIGN KEY (network, account_id, portal_id, request_id)
		REFERENCES local_history_request (network, account_id, portal_id, request_id)
);
CREATE TABLE local_observation_cursor (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    last_sequence INTEGER NOT NULL CHECK (last_sequence >= 0)
);
INSERT INTO local_observation_cursor VALUES(1,5);
CREATE TABLE local_message_removal (
    sequence INTEGER PRIMARY KEY,
    event_id TEXT NOT NULL UNIQUE,
    network TEXT NOT NULL,
    account_id TEXT NOT NULL,
    portal_id TEXT NOT NULL,
    receiver_id TEXT NOT NULL,
    message_id TEXT NOT NULL,
    observed_at TEXT NOT NULL, link_epoch TEXT,
    UNIQUE (network, account_id, portal_id, receiver_id, message_id)
);
INSERT INTO local_message_removal VALUES(5,'$2d97c7bd6647561938f9cfadb9a48ef7855c6eb8b42c7bb3ea62c7625f556627:telephone.local','whatsapp','60123456789','60111111111@s.whatsapp.net','60123456789','60111111111@s.whatsapp.net:60111111111@s.whatsapp.net:3EB0AAAA000000000003','2026-10-12T12:38:05.067046Z','746b2b7f0506b9b6d788667e0b2e32c2d162e8a4874ed99e');
CREATE TABLE local_account_lineage (
    network TEXT NOT NULL CHECK (network = 'whatsapp'),
    account_id TEXT NOT NULL CHECK (length(CAST(account_id AS BLOB)) BETWEEN 1 AND 256 AND instr(account_id, char(0)) = 0),
    bridge_id TEXT NOT NULL CHECK (length(CAST(bridge_id AS BLOB)) BETWEEN 1 AND 256 AND instr(bridge_id, char(0)) = 0),
    owner_id TEXT NOT NULL CHECK (length(CAST(owner_id AS BLOB)) BETWEEN 1 AND 256 AND instr(owner_id, char(0)) = 0),
    connection_id TEXT NOT NULL CHECK (length(connection_id) = 48 AND connection_id NOT GLOB '*[^0-9a-f]*'),
    attempt_id TEXT NOT NULL CHECK (length(CAST(attempt_id AS BLOB)) BETWEEN 1 AND 256 AND instr(attempt_id, char(0)) = 0),
    epoch TEXT NOT NULL UNIQUE CHECK (length(epoch) = 48 AND epoch NOT GLOB '*[^0-9a-f]*'),
    recorded_at TEXT NOT NULL,
    PRIMARY KEY (network, account_id),
    UNIQUE (network, attempt_id)
);
INSERT INTO local_account_lineage VALUES('whatsapp','60123456789','telephone-whatsapp','@owner:telephone.local','a1356192c1d571fc8392ca77e36003c59bf2f61681a21202','pre-017-attempt','746b2b7f0506b9b6d788667e0b2e32c2d162e8a4874ed99e','2026-10-12T12:38:05.064592Z');
CREATE TABLE local_upload_window (
    window_id INTEGER PRIMARY KEY AUTOINCREMENT,
    connection_id TEXT NOT NULL CHECK (length(connection_id) = 48 AND connection_id NOT GLOB '*[^0-9a-f]*'),
    network TEXT NOT NULL CHECK (network IN ('whatsapp', 'instagram', 'facebook_messenger')),
    account_id TEXT NOT NULL CHECK (length(CAST(account_id AS BLOB)) BETWEEN 1 AND 256 AND instr(account_id, char(0)) = 0),
    link_epoch TEXT CHECK (link_epoch IS NULL OR (length(link_epoch) = 48 AND link_epoch NOT GLOB '*[^0-9a-f]*')),
    after_sequence INTEGER NOT NULL CHECK (typeof(after_sequence) = 'integer' AND after_sequence >= 0),
    through_sequence INTEGER NOT NULL CHECK (typeof(through_sequence) = 'integer' AND through_sequence > after_sequence),
    member_count INTEGER NOT NULL CHECK (typeof(member_count) = 'integer' AND member_count BETWEEN 1 AND 100),
    identity_digest TEXT NOT NULL CHECK (length(identity_digest) = 64 AND identity_digest NOT GLOB '*[^0-9a-f]*'),
    closed_at TEXT NOT NULL CHECK (length(CAST(closed_at AS BLOB)) BETWEEN 1 AND 64 AND instr(closed_at, char(0)) = 0),
    UNIQUE (connection_id, network, account_id, after_sequence)
);
INSERT INTO local_upload_window VALUES(1,'a1356192c1d571fc8392ca77e36003c59bf2f61681a21202','whatsapp','60123456789','746b2b7f0506b9b6d788667e0b2e32c2d162e8a4874ed99e',0,5,5,'771821717e5e67afab12982b89e031e44957150fbd3de910bf9ba827535c1a7c','2026-10-12T12:38:05.068374Z');
CREATE TABLE local_paid_prep_scope (
    scope_id INTEGER PRIMARY KEY AUTOINCREMENT,
    control_origin TEXT NOT NULL CHECK (length(CAST(control_origin AS BLOB)) BETWEEN 1 AND 512 AND instr(control_origin, char(0)) = 0),
    actor_id TEXT NOT NULL CHECK (length(CAST(actor_id AS BLOB)) BETWEEN 1 AND 1024 AND instr(actor_id, char(0)) = 0),
    installation_id TEXT NOT NULL CHECK (length(CAST(installation_id AS BLOB)) BETWEEN 1 AND 1024 AND instr(installation_id, char(0)) = 0),
    registration_id TEXT NOT NULL CHECK (length(CAST(registration_id AS BLOB)) BETWEEN 1 AND 1024 AND instr(registration_id, char(0)) = 0),
    source_link_id TEXT NOT NULL CHECK (length(CAST(source_link_id AS BLOB)) BETWEEN 1 AND 1024 AND instr(source_link_id, char(0)) = 0),
    owner_connection_id TEXT NOT NULL CHECK (length(CAST(owner_connection_id AS BLOB)) BETWEEN 1 AND 1024 AND instr(owner_connection_id, char(0)) = 0),
    local_connection_id TEXT NOT NULL CHECK (length(CAST(local_connection_id AS BLOB)) BETWEEN 1 AND 48 AND instr(local_connection_id, char(0)) = 0 AND length(local_connection_id) = 48 AND local_connection_id NOT GLOB '*[^0-9a-f]*'),
    network TEXT NOT NULL CHECK (length(CAST(network AS BLOB)) BETWEEN 1 AND 256 AND instr(network, char(0)) = 0 AND network = 'whatsapp'),
    account_id TEXT NOT NULL CHECK (length(CAST(account_id AS BLOB)) BETWEEN 1 AND 256 AND instr(account_id, char(0)) = 0),
    link_epoch TEXT NOT NULL CHECK (length(CAST(link_epoch AS BLOB)) BETWEEN 1 AND 48 AND instr(link_epoch, char(0)) = 0 AND length(link_epoch) = 48 AND link_epoch NOT GLOB '*[^0-9a-f]*'),
    group_id TEXT NOT NULL CHECK (length(CAST(group_id AS BLOB)) BETWEEN 1 AND 1024 AND instr(group_id, char(0)) = 0),
    portal_id TEXT NOT NULL CHECK (length(CAST(portal_id AS BLOB)) BETWEEN 1 AND 256 AND instr(portal_id, char(0)) = 0),
    assignment_id TEXT NOT NULL CHECK (length(CAST(assignment_id AS BLOB)) BETWEEN 1 AND 1024 AND instr(assignment_id, char(0)) = 0),
    group_access_revision INTEGER NOT NULL CHECK (typeof(group_access_revision)='integer' AND group_access_revision BETWEEN 0 AND 9007199254740991),
    selection_revision INTEGER NOT NULL CHECK (typeof(selection_revision)='integer' AND selection_revision BETWEEN 0 AND 9007199254740991),
    assignment_epoch INTEGER NOT NULL CHECK (typeof(assignment_epoch)='integer' AND assignment_epoch BETWEEN 0 AND 9007199254740991),
    selection_mode TEXT NOT NULL CHECK (selection_mode IN ('all', 'explicit')),
    cursor_sequence INTEGER NOT NULL DEFAULT 0 CHECK (typeof(cursor_sequence)='integer' AND cursor_sequence>=0),
    UNIQUE (control_origin,actor_id,installation_id,source_link_id,group_id,portal_id,group_access_revision,selection_revision,assignment_id,assignment_epoch)
);
INSERT INTO local_paid_prep_scope VALUES(1,'https://control.test','actor','installation','registration','source-link','owner-connection','a1356192c1d571fc8392ca77e36003c59bf2f61681a21202','whatsapp','60123456789','746b2b7f0506b9b6d788667e0b2e32c2d162e8a4874ed99e','group','60111111111@s.whatsapp.net','assignment',1,1,1,'all',0);
CREATE TABLE local_paid_prep_window (
    scope_id INTEGER NOT NULL REFERENCES local_paid_prep_scope(scope_id) ON DELETE RESTRICT,
    window_id INTEGER NOT NULL REFERENCES local_upload_window(window_id) ON DELETE RESTRICT,
    after_sequence INTEGER NOT NULL CHECK (typeof(after_sequence)='integer' AND after_sequence>=0),
    through_sequence INTEGER NOT NULL CHECK (typeof(through_sequence)='integer' AND through_sequence>after_sequence),
    member_count INTEGER NOT NULL CHECK (typeof(member_count)='integer' AND member_count BETWEEN 1 AND 100),
    identity_digest TEXT NOT NULL CHECK (length(identity_digest)=64 AND identity_digest NOT GLOB '*[^0-9a-f]*'),
    PRIMARY KEY (scope_id,window_id),
    UNIQUE (scope_id,after_sequence),
    UNIQUE (scope_id,through_sequence)
);
INSERT INTO local_paid_prep_window VALUES(1,1,0,5,5,'771821717e5e67afab12982b89e031e44957150fbd3de910bf9ba827535c1a7c');
CREATE TABLE local_paid_prep_member (
    scope_id INTEGER NOT NULL,
    window_id INTEGER NOT NULL,
    sequence INTEGER NOT NULL CHECK (typeof(sequence)='integer' AND sequence>0),
    kind TEXT NOT NULL CHECK (kind IN ('event','removal')),
    event_id TEXT NOT NULL CHECK (length(CAST(event_id AS BLOB)) BETWEEN 1 AND 256 AND instr(event_id,char(0))=0),
    disposition TEXT NOT NULL CHECK (disposition IN ('selected_candidate','deferred_lineage','deferred_other_chat')), upload_disposition TEXT CHECK (
  upload_disposition IN ('eligible','deferred_lineage','deferred_other_chat','deferred_provenance','deferred_removed','deferred_variant','deferred_invalid')
),
    PRIMARY KEY (scope_id,window_id,sequence),
    UNIQUE (scope_id,window_id,kind,event_id),
    FOREIGN KEY (scope_id,window_id) REFERENCES local_paid_prep_window(scope_id,window_id) ON DELETE RESTRICT
);
INSERT INTO local_paid_prep_member VALUES(1,1,1,'event','$08ec3585572108f63334106393cac82eb217a45087733fea0a2e36ab3861c5ed:telephone.local','selected_candidate',NULL);
INSERT INTO local_paid_prep_member VALUES(1,1,2,'event','$8591d93c0c74ea5e177736f81e55b84e4d732c888c5dc346510746752a3ca393:telephone.local','selected_candidate',NULL);
INSERT INTO local_paid_prep_member VALUES(1,1,3,'event','$f30610223fa9b88172fcb303a3e350bcbfe6410014788f334a84badf8b03c734:telephone.local','selected_candidate',NULL);
INSERT INTO local_paid_prep_member VALUES(1,1,4,'event','$01f1e2edbbe9d10668d5f6db8a945cb1999b2d43428680b47a3c704e224ed8ad:telephone.local','selected_candidate',NULL);
CREATE TABLE local_paid_upload_batch (
  batch_id TEXT PRIMARY KEY CHECK(length(batch_id)=64 AND batch_id NOT GLOB '*[^0-9a-f]*'),
  scope_id INTEGER NOT NULL,
  window_id INTEGER NOT NULL,
  subset_after INTEGER NOT NULL CHECK(subset_after>=0),
  subset_through INTEGER NOT NULL CHECK(subset_through>subset_after),
  encoder_version INTEGER NOT NULL CHECK(encoder_version=1),
  connection_generation TEXT NOT NULL CHECK(length(connection_generation)=48 AND connection_generation NOT GLOB '*[^0-9a-f]*'),
  session_id TEXT NOT NULL CHECK(length(CAST(session_id AS BLOB)) BETWEEN 1 AND 1024),
  reservation_id TEXT NOT NULL CHECK(length(CAST(reservation_id AS BLOB)) BETWEEN 1 AND 1024),
  worker_fence INTEGER NOT NULL CHECK(worker_fence BETWEEN 1 AND 9007199254740991),
  lease_id TEXT NOT NULL CHECK(length(CAST(lease_id AS BLOB)) BETWEEN 1 AND 1024),
  lease_generation INTEGER NOT NULL CHECK(lease_generation BETWEEN 0 AND 9007199254740991),
  body_sha256 TEXT NOT NULL CHECK(length(body_sha256)=64 AND body_sha256 NOT GLOB '*[^0-9a-f]*'),
  body_bytes INTEGER NOT NULL CHECK(body_bytes BETWEEN 1 AND 1048576),
  observation_count INTEGER NOT NULL CHECK(observation_count BETWEEN 1 AND 100),
  state TEXT NOT NULL CHECK(state IN ('pending','received','unreplayable')),
  FOREIGN KEY(scope_id,window_id) REFERENCES local_paid_prep_window(scope_id,window_id),
  UNIQUE(scope_id,window_id,subset_after,encoder_version,connection_generation,session_id,reservation_id,worker_fence,lease_id,lease_generation)
);
INSERT INTO local_paid_upload_batch VALUES('bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',1,1,0,1,1,'dddddddddddddddddddddddddddddddddddddddddddddddd','session','reservation',1,'lease',0,'cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc',10,1,'pending');
CREATE TABLE local_paid_upload_member (
  batch_id TEXT NOT NULL REFERENCES local_paid_upload_batch(batch_id),
  sequence INTEGER NOT NULL CHECK(sequence>0),
  kind TEXT NOT NULL CHECK(kind='event'),
  event_id TEXT NOT NULL CHECK(length(CAST(event_id AS BLOB)) BETWEEN 1 AND 256),
  PRIMARY KEY(batch_id,sequence),
  UNIQUE(batch_id,kind,event_id)
);
INSERT INTO local_paid_upload_member VALUES('bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',1,'event','$08ec3585572108f63334106393cac82eb217a45087733fea0a2e36ab3861c5ed:telephone.local');
CREATE TABLE local_context_time_index (
    sequence INTEGER PRIMARY KEY REFERENCES local_event(sequence) ON DELETE CASCADE,
    network TEXT NOT NULL CHECK(network IN ('whatsapp','instagram','facebook_messenger')),
    account_id TEXT NOT NULL CHECK(length(CAST(account_id AS BLOB)) BETWEEN 1 AND 256 AND instr(account_id,char(0))=0),
    portal_id TEXT NOT NULL CHECK(length(CAST(portal_id AS BLOB)) BETWEEN 1 AND 256 AND instr(portal_id,char(0))=0),
    receiver_id TEXT NOT NULL CHECK(receiver_id=account_id),
    source_time_order TEXT,
    valid INTEGER NOT NULL CHECK(valid IN (0,1)),
    CHECK((valid=0 AND source_time_order IS NULL) OR
          (valid=1 AND typeof(source_time_order)='text' AND length(CAST(source_time_order AS BLOB))=30))
);
INSERT INTO local_context_time_index VALUES(1,'whatsapp','60123456789','60111111111@s.whatsapp.net','60123456789','2026-10-01T08:00:00.000000000Z',1);
INSERT INTO local_context_time_index VALUES(2,'whatsapp','60123456789','60111111111@s.whatsapp.net','60123456789','2026-10-01T08:01:00.000000000Z',1);
INSERT INTO local_context_time_index VALUES(4,'whatsapp','60123456789','60111111111@s.whatsapp.net','60123456789','2026-10-01T08:03:00.000000000Z',1);
CREATE TABLE local_context_time_index_progress (
    id INTEGER PRIMARY KEY CHECK(id=1),
    target_sequence INTEGER NOT NULL CHECK(target_sequence>=0),
    cursor_sequence INTEGER NOT NULL CHECK(cursor_sequence>=0 AND cursor_sequence<=target_sequence)
);
INSERT INTO local_context_time_index_progress VALUES(1,0,0);
CREATE TABLE local_paid_upload_terminal (
    batch_id TEXT PRIMARY KEY REFERENCES local_paid_upload_batch(batch_id),
    lookup_binding BLOB NOT NULL CHECK(typeof(lookup_binding)='blob' AND length(lookup_binding) BETWEEN 1 AND 262144),
    upload_binding BLOB NOT NULL CHECK(typeof(upload_binding)='blob' AND length(upload_binding) BETWEEN 1 AND 262144),
    member_binding BLOB NOT NULL CHECK(typeof(member_binding)='blob' AND length(member_binding) BETWEEN 1 AND 262144),
    terminal_payload TEXT NOT NULL CHECK(length(CAST(terminal_payload AS BLOB)) BETWEEN 1 AND 4096),
    acceptance_id TEXT NOT NULL CHECK(length(acceptance_id)=64 AND acceptance_id NOT GLOB '*[^0-9a-f]*'),
    acceptance_digest TEXT NOT NULL CHECK(length(acceptance_digest)=64 AND acceptance_digest NOT GLOB '*[^0-9a-f]*')
);
CREATE TABLE local_whatsapp_history_notice (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    network TEXT NOT NULL CHECK (network = 'whatsapp'),
    owner_id TEXT NOT NULL CHECK (owner_id = '@owner:telephone.local'),
    account_id TEXT NOT NULL CHECK (length(CAST(account_id AS BLOB)) BETWEEN 1 AND 256),
    link_epoch TEXT NOT NULL CHECK (length(link_epoch) = 48 AND link_epoch NOT GLOB '*[^0-9a-f]*'),
    capture_generation INTEGER NOT NULL CHECK (capture_generation > 0),
    source_notification_id TEXT NOT NULL CHECK (length(CAST(source_notification_id AS BLOB)) BETWEEN 1 AND 256),
    direct_path TEXT NOT NULL CHECK (length(CAST(direct_path AS BLOB)) BETWEEN 1 AND 2048),
    media_key BLOB NOT NULL CHECK (length(media_key) = 32),
    file_sha256 BLOB NOT NULL CHECK (length(file_sha256) = 32),
    file_enc_sha256 BLOB NOT NULL CHECK (length(file_enc_sha256) = 32),
    enc_handle TEXT CHECK (enc_handle IS NULL OR length(CAST(enc_handle AS BLOB)) <= 512),
    file_length INTEGER CHECK (file_length IS NULL OR file_length BETWEEN 1 AND 8388608),
    sync_type INTEGER NOT NULL CHECK (sync_type BETWEEN 0 AND 6),
    chunk_order INTEGER CHECK (chunk_order IS NULL OR chunk_order BETWEEN 0 AND 4294967295),
    progress INTEGER CHECK (progress IS NULL OR progress BETWEEN 0 AND 4294967295),
    oldest_message_seconds INTEGER,
    original_message_id TEXT CHECK (original_message_id IS NULL OR length(CAST(original_message_id AS BLOB)) BETWEEN 0 AND 256),
    metadata_bytes INTEGER NOT NULL CHECK (metadata_bytes BETWEEN 1 AND 65536),
    projection_sha256 BLOB NOT NULL CHECK (length(projection_sha256) = 32),
    observed_at TEXT NOT NULL CHECK (length(observed_at) = 30 AND observed_at GLOB '????-??-??T??:??:??.?????????Z'),
    state TEXT NOT NULL DEFAULT 'pending' CHECK (state = 'pending'),
    UNIQUE(network, account_id, link_epoch, source_notification_id),
    FOREIGN KEY(network, account_id, link_epoch)
        REFERENCES local_account_lineage(network, account_id, epoch) ON DELETE CASCADE
);
INSERT INTO local_whatsapp_history_notice VALUES(1,'whatsapp','@owner:telephone.local','60123456789','746b2b7f0506b9b6d788667e0b2e32c2d162e8a4874ed99e',1,'notice-0001','/direct',X'0000000000000000000000000000000000000000000000000000000000000000',X'0000000000000000000000000000000000000000000000000000000000000000',X'0000000000000000000000000000000000000000000000000000000000000000',NULL,NULL,1,NULL,NULL,NULL,NULL,1,X'0000000000000000000000000000000000000000000000000000000000000000','2026-10-05T01:02:03.000000004Z','pending');
CREATE TABLE local_whatsapp_history_gap (
    network TEXT NOT NULL CHECK (network = 'whatsapp'),
    account_id TEXT NOT NULL,
    link_epoch TEXT NOT NULL,
    reason TEXT NOT NULL CHECK (reason IN
        ('inline_payload','invalid_metadata','metadata_over_limit','queue_full',
         'identity_conflict')),
    observed_count INTEGER NOT NULL CHECK (observed_count BETWEEN 1 AND 9223372036854775807),
    count_overflow INTEGER NOT NULL DEFAULT 0 CHECK (count_overflow IN (0,1)),
    first_observed_at TEXT NOT NULL,
    last_observed_at TEXT NOT NULL,
    PRIMARY KEY(network, account_id, link_epoch, reason),
    FOREIGN KEY(network, account_id, link_epoch)
        REFERENCES local_account_lineage(network, account_id, epoch) ON DELETE CASCADE
);
CREATE TABLE local_send_cursor (
    singleton INTEGER PRIMARY KEY CHECK (singleton=1),
    sequence INTEGER NOT NULL CHECK (sequence>=0)
);
INSERT INTO local_send_cursor VALUES(1,1);
CREATE TABLE version (version INTEGER, compat INTEGER);
INSERT INTO version VALUES(30,9);
CREATE TABLE IF NOT EXISTS "user" (
	bridge_id       TEXT NOT NULL,
	mxid            TEXT NOT NULL,

	management_room TEXT,
	access_token    TEXT,

	PRIMARY KEY (bridge_id, mxid)
);
INSERT INTO user VALUES('telephone-whatsapp','@owner:telephone.local','!88490c63e01898b11b62b0d8b81e01a9414bc77ae8301c73de7b61d6515de8cc:telephone.local',NULL);
CREATE TABLE user_login (
	bridge_id      TEXT  NOT NULL,
	user_mxid      TEXT  NOT NULL,
	id             TEXT  NOT NULL,
	remote_name    TEXT  NOT NULL,
	remote_profile jsonb,
	space_room     TEXT,
	metadata       jsonb NOT NULL,

	PRIMARY KEY (bridge_id, id),
	CONSTRAINT user_login_user_fkey FOREIGN KEY (bridge_id, user_mxid)
		REFERENCES "user" (bridge_id, mxid)
		ON DELETE CASCADE ON UPDATE CASCADE
);
INSERT INTO user_login VALUES('telephone-whatsapp','@owner:telephone.local','60123456789','',NULL,'!88490c63e01898b11b62b0d8b81e01a9414bc77ae8301c73de7b61d6515de8cc:telephone.local','{"wa_device_id":1,"phone_last_seen":0,"phone_last_pinged":0,"timezone":""}');
CREATE TABLE portal (
	bridge_id       TEXT    NOT NULL,
	id              TEXT    NOT NULL,
	receiver        TEXT    NOT NULL,
	mxid            TEXT,

	parent_id       TEXT,
	parent_receiver TEXT    NOT NULL DEFAULT '',

	relay_bridge_id TEXT,
	relay_login_id  TEXT,

	other_user_id   TEXT,

	name            TEXT    NOT NULL,
	topic           TEXT    NOT NULL,
	avatar_id       TEXT    NOT NULL,
	avatar_hash     TEXT    NOT NULL,
	avatar_mxc      TEXT    NOT NULL,
	name_set        BOOLEAN NOT NULL,
	avatar_set      BOOLEAN NOT NULL,
	topic_set       BOOLEAN NOT NULL,
	name_is_custom  BOOLEAN NOT NULL DEFAULT false,
	in_space        BOOLEAN NOT NULL,
	message_request BOOLEAN NOT NULL DEFAULT false,
	room_type       TEXT    NOT NULL,
	disappear_type  TEXT,
	disappear_timer BIGINT,
	cap_state       jsonb,
	metadata        jsonb   NOT NULL,

	PRIMARY KEY (bridge_id, id, receiver),
	CONSTRAINT portal_parent_fkey FOREIGN KEY (bridge_id, parent_id, parent_receiver)
		-- Deletes aren't allowed to cascade here:
		-- children should be re-parented or cleaned up manually
		REFERENCES portal (bridge_id, id, receiver) ON UPDATE CASCADE,
	CONSTRAINT portal_relay_fkey FOREIGN KEY (relay_bridge_id, relay_login_id)
		REFERENCES user_login (bridge_id, id)
		ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO portal VALUES('telephone-whatsapp','60111111111@s.whatsapp.net','60123456789','!88490c63e01898b11b62b0d8b81e01a9414bc77ae8301c73de7b61d6515de8cc:telephone.local',NULL,'',NULL,NULL,'60111111111','Alice','','','','mxc://telephone.local/8177612f72e15c6528d81fe2d8e99f8f9e51341b00de48c4',1,0,1,0,0,0,'dm',NULL,NULL,'{"source":"","id":"","flags":0}','{}');
CREATE TABLE ghost (
	bridge_id        TEXT    NOT NULL,
	id               TEXT    NOT NULL,

	name             TEXT    NOT NULL,
	avatar_id        TEXT    NOT NULL,
	avatar_hash      TEXT    NOT NULL,
	avatar_mxc       TEXT    NOT NULL,
	name_set         BOOLEAN NOT NULL,
	avatar_set       BOOLEAN NOT NULL,
	contact_info_set BOOLEAN NOT NULL,
	is_bot           BOOLEAN NOT NULL,
	identifiers      jsonb   NOT NULL,
	extra_profile    jsonb,
	metadata         jsonb   NOT NULL,

	PRIMARY KEY (bridge_id, id)
);
INSERT INTO ghost VALUES('telephone-whatsapp','60111111111','Alice','','','mxc://telephone.local/8177612f72e15c6528d81fe2d8e99f8f9e51341b00de48c4',1,1,0,0,'["tel:+60111111111"]','null','{}');
INSERT INTO ghost VALUES('telephone-whatsapp','60123456789','Owner','','','mxc://telephone.local/8177612f72e15c6528d81fe2d8e99f8f9e51341b00de48c4',1,1,0,0,'["tel:+60123456789"]','null','{}');
CREATE TABLE message (
	-- Messages have an extra rowid to allow a single relates_to column with ON DELETE SET NULL
	-- If the foreign key used (bridge_id, relates_to), then deleting the target column
	-- would try to set bridge_id to null as well.

	rowid              INTEGER PRIMARY KEY,

	bridge_id        TEXT    NOT NULL,
	id               TEXT    NOT NULL,
	part_id          TEXT    NOT NULL,
	mxid             TEXT    NOT NULL,

	room_id          TEXT    NOT NULL,
	room_receiver    TEXT    NOT NULL,
	sender_id        TEXT    NOT NULL,
	sender_mxid      TEXT    NOT NULL,
	timestamp        BIGINT  NOT NULL,
	edit_count       INTEGER NOT NULL,
	double_puppeted  BOOLEAN,
	thread_root_id   TEXT,
	reply_to_id      TEXT,
	reply_to_part_id TEXT,
	send_txn_id      TEXT,
	metadata         jsonb   NOT NULL,

	CONSTRAINT message_room_fkey FOREIGN KEY (bridge_id, room_id, room_receiver)
		REFERENCES portal (bridge_id, id, receiver)
		ON DELETE CASCADE ON UPDATE CASCADE,
	CONSTRAINT message_sender_fkey FOREIGN KEY (bridge_id, sender_id)
		REFERENCES ghost (bridge_id, id)
		ON DELETE CASCADE ON UPDATE CASCADE,
	CONSTRAINT message_real_pkey UNIQUE (bridge_id, room_receiver, id, part_id),
	CONSTRAINT message_mxid_unique UNIQUE (bridge_id, mxid),
	CONSTRAINT message_txn_id_unique UNIQUE (bridge_id, room_receiver, send_txn_id)
);
INSERT INTO message VALUES(1,'telephone-whatsapp','60111111111@s.whatsapp.net:60111111111@s.whatsapp.net:3EB0AAAA000000000001','','$08ec3585572108f63334106393cac82eb217a45087733fea0a2e36ab3861c5ed:telephone.local','60111111111@s.whatsapp.net','60123456789','60111111111','',1790841600000000000,0,0,NULL,NULL,NULL,NULL,'{}');
INSERT INTO message VALUES(2,'telephone-whatsapp','60111111111@s.whatsapp.net:60111111111@s.whatsapp.net:3EB0AAAA000000000002','','$8591d93c0c74ea5e177736f81e55b84e4d732c888c5dc346510746752a3ca393:telephone.local','60111111111@s.whatsapp.net','60123456789','60111111111','',1790841660000000000,0,0,NULL,NULL,NULL,NULL,'{}');
INSERT INTO message VALUES(3,'telephone-whatsapp','60111111111@s.whatsapp.net:60111111111@s.whatsapp.net:3EB0AAAA000000000003','','$f30610223fa9b88172fcb303a3e350bcbfe6410014788f334a84badf8b03c734:telephone.local','60111111111@s.whatsapp.net','60123456789','60111111111','',1790841720000000000,0,0,NULL,NULL,NULL,NULL,'{}');
INSERT INTO message VALUES(4,'telephone-whatsapp','60111111111@s.whatsapp.net:60123456789@s.whatsapp.net:3EB0OWN0000000000001','','$01f1e2edbbe9d10668d5f6db8a945cb1999b2d43428680b47a3c704e224ed8ad:telephone.local','60111111111@s.whatsapp.net','60123456789','60123456789','@owner:telephone.local',1790841780000000000,0,0,NULL,NULL,NULL,NULL,'{}');
CREATE TABLE disappearing_message (
	bridge_id    TEXT   NOT NULL,
	mx_room      TEXT   NOT NULL,
	mxid         TEXT   NOT NULL,
	timestamp    BIGINT NOT NULL DEFAULT 0,
	type         TEXT   NOT NULL,
	timer        BIGINT NOT NULL,
	disappear_at BIGINT,

	PRIMARY KEY (bridge_id, mxid),
    CONSTRAINT disappearing_message_portal_fkey
        FOREIGN KEY (bridge_id, mx_room)
        REFERENCES portal (bridge_id, mxid)
        ON DELETE CASCADE
);
INSERT INTO disappearing_message VALUES('telephone-whatsapp','!88490c63e01898b11b62b0d8b81e01a9414bc77ae8301c73de7b61d6515de8cc:telephone.local','$08ec3585572108f63334106393cac82eb217a45087733fea0a2e36ab3861c5ed:telephone.local',1790841600000000000,'after_read',3600000000000,NULL);
CREATE TABLE reaction (
	bridge_id       TEXT   NOT NULL,
	message_id      TEXT   NOT NULL,
	message_part_id TEXT   NOT NULL,
	sender_id       TEXT   NOT NULL,
	sender_mxid     TEXT   NOT NULL DEFAULT '',
	emoji_id        TEXT   NOT NULL,
	room_id         TEXT   NOT NULL,
	room_receiver   TEXT   NOT NULL,
	mxid            TEXT   NOT NULL,

	timestamp       BIGINT NOT NULL,
	emoji           TEXT   NOT NULL,
	metadata        jsonb  NOT NULL,

	PRIMARY KEY (bridge_id, room_receiver, message_id, message_part_id, sender_id, emoji_id),
	CONSTRAINT reaction_room_fkey FOREIGN KEY (bridge_id, room_id, room_receiver)
		REFERENCES portal (bridge_id, id, receiver)
		ON DELETE CASCADE ON UPDATE CASCADE,
	CONSTRAINT reaction_message_fkey FOREIGN KEY (bridge_id, room_receiver, message_id, message_part_id)
		REFERENCES message (bridge_id, room_receiver, id, part_id)
		ON DELETE CASCADE ON UPDATE CASCADE,
	CONSTRAINT reaction_sender_fkey FOREIGN KEY (bridge_id, sender_id)
		REFERENCES ghost (bridge_id, id)
		ON DELETE CASCADE ON UPDATE CASCADE,
	CONSTRAINT reaction_mxid_unique UNIQUE (bridge_id, mxid)
);
INSERT INTO reaction VALUES('telephone-whatsapp','60111111111@s.whatsapp.net:60111111111@s.whatsapp.net:3EB0AAAA000000000001','','60111111111','@ghost_NjAxMTExMTExMTE:telephone.local','','60111111111@s.whatsapp.net','60123456789','$reaction-0001:telephone.local',1790841600000000000,'👍','{}');
CREATE TABLE user_portal (
	bridge_id       TEXT    NOT NULL,
	user_mxid       TEXT    NOT NULL,
	login_id        TEXT    NOT NULL,
	portal_id       TEXT    NOT NULL,
	portal_receiver TEXT    NOT NULL,
	in_space        BOOLEAN NOT NULL,
	preferred       BOOLEAN NOT NULL,
	last_read       BIGINT,

	PRIMARY KEY (bridge_id, user_mxid, login_id, portal_id, portal_receiver),
	CONSTRAINT user_portal_user_login_fkey FOREIGN KEY (bridge_id, login_id)
		REFERENCES user_login (bridge_id, id)
		ON DELETE CASCADE ON UPDATE CASCADE,
	CONSTRAINT user_portal_portal_fkey FOREIGN KEY (bridge_id, portal_id, portal_receiver)
		REFERENCES portal (bridge_id, id, receiver)
		ON DELETE CASCADE ON UPDATE CASCADE
);
INSERT INTO user_portal VALUES('telephone-whatsapp','@owner:telephone.local','60123456789','60111111111@s.whatsapp.net','60123456789',0,0,1790841600000000000);
CREATE TABLE backfill_task (
	bridge_id            TEXT    NOT NULL,
	portal_id            TEXT    NOT NULL,
	portal_receiver      TEXT    NOT NULL,
	user_login_id        TEXT    NOT NULL,

	batch_count          INTEGER NOT NULL,
	is_done              BOOLEAN NOT NULL,
	queue_done           BOOLEAN NOT NULL DEFAULT false,
	cursor               TEXT,
	oldest_message_id    TEXT,
	dispatched_at        BIGINT,
	completed_at         BIGINT,
	next_dispatch_min_ts BIGINT  NOT NULL,

	PRIMARY KEY (bridge_id, portal_id, portal_receiver),
	CONSTRAINT backfill_queue_portal_fkey FOREIGN KEY (bridge_id, portal_id, portal_receiver)
		REFERENCES portal (bridge_id, id, receiver)
		ON DELETE CASCADE ON UPDATE CASCADE
);
INSERT INTO backfill_task VALUES('telephone-whatsapp','60111111111@s.whatsapp.net','60123456789','60123456789',0,0,0,NULL,NULL,NULL,NULL,1790841600000000000);
CREATE TABLE kv_store (
	bridge_id TEXT NOT NULL,
	key       TEXT NOT NULL,
	value     TEXT NOT NULL,

	PRIMARY KEY (bridge_id, key)
);
INSERT INTO kv_store VALUES('telephone-whatsapp','split_portals_enabled','true');
INSERT INTO kv_store VALUES('telephone-whatsapp','whatsapp_lid_dms_migrated','true');
INSERT INTO kv_store VALUES('telephone-whatsapp','whatsapp_lid_avatars_resynced','true');
INSERT INTO kv_store VALUES('telephone-whatsapp','bridge_info_version','1,9');
INSERT INTO kv_store VALUES('telephone-whatsapp','recovery_key','kv-value');
CREATE TABLE public_media (
	bridge_id TEXT   NOT NULL,
	public_id TEXT   NOT NULL,
	mxc       TEXT   NOT NULL,
	keys      jsonb,
	mimetype  TEXT,
	expiry    BIGINT,

	PRIMARY KEY (bridge_id, public_id)
);
INSERT INTO public_media VALUES('telephone-whatsapp','public-0001','mxc://telephone.local/public-0001',NULL,'image/png',NULL);
CREATE TABLE whatsmeow_version (version INTEGER, compat INTEGER);
INSERT INTO whatsmeow_version VALUES(15,8);
CREATE TABLE whatsmeow_device (
	jid TEXT PRIMARY KEY,
	lid TEXT,

	facebook_uuid uuid,

	registration_id BIGINT NOT NULL CHECK ( registration_id >= 0 AND registration_id < 4294967296 ),

	noise_key    bytea NOT NULL CHECK ( length(noise_key) = 32 ),
	identity_key bytea NOT NULL CHECK ( length(identity_key) = 32 ),

	signed_pre_key     bytea   NOT NULL CHECK ( length(signed_pre_key) = 32 ),
	signed_pre_key_id  INTEGER NOT NULL CHECK ( signed_pre_key_id >= 0 AND signed_pre_key_id < 16777216 ),
	signed_pre_key_sig bytea   NOT NULL CHECK ( length(signed_pre_key_sig) = 64 ),

	adv_key             bytea NOT NULL,
	adv_details         bytea NOT NULL,
	adv_account_sig     bytea NOT NULL CHECK ( length(adv_account_sig) = 64 ),
	adv_account_sig_key bytea NOT NULL CHECK ( length(adv_account_sig_key) = 32 ),
	adv_device_sig      bytea NOT NULL CHECK ( length(adv_device_sig) = 64 ),

	platform      TEXT NOT NULL DEFAULT '',
	business_name TEXT NOT NULL DEFAULT '',
	push_name     TEXT NOT NULL DEFAULT '',

	lid_migration_ts BIGINT NOT NULL DEFAULT 0,

	companion_meta_nonce TEXT NOT NULL DEFAULT ''
);
INSERT INTO whatsmeow_device VALUES('60123456789:1@s.whatsapp.net',NULL,NULL,1086375542,X'1111111111111111111111111111111111111111111111111111111111111111',X'2222222222222222222222222222222222222222222222222222222222222222',X'3333333333333333333333333333333333333333333333333333333333333333',1,X'44444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444444',X'5555555555555555555555555555555555555555555555555555555555555555',X'',X'66666666666666666666666666666666666666666666666666666666666666666666666666666666666666666666666666666666666666666666666666666666',X'7777777777777777777777777777777777777777777777777777777777777777',X'88888888888888888888888888888888888888888888888888888888888888888888888888888888888888888888888888888888888888888888888888888888','','','',0,'');
CREATE TABLE whatsmeow_identity_keys (
	our_jid  TEXT,
	their_id TEXT,
	identity bytea NOT NULL CHECK ( length(identity) = 32 ),

	PRIMARY KEY (our_jid, their_id),
	FOREIGN KEY (our_jid) REFERENCES whatsmeow_device(jid) ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE TABLE whatsmeow_pre_keys (
	jid      TEXT,
	key_id   INTEGER          CHECK ( key_id >= 0 AND key_id < 16777216 ),
	key      bytea   NOT NULL CHECK ( length(key) = 32 ),
	uploaded BOOLEAN NOT NULL,

	PRIMARY KEY (jid, key_id),
	FOREIGN KEY (jid) REFERENCES whatsmeow_device(jid) ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE TABLE whatsmeow_sessions (
	our_jid  TEXT,
	their_id TEXT,
	session  bytea,

	PRIMARY KEY (our_jid, their_id),
	FOREIGN KEY (our_jid) REFERENCES whatsmeow_device(jid) ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE TABLE whatsmeow_sender_keys (
	our_jid    TEXT,
	chat_id    TEXT,
	sender_id  TEXT,
	sender_key bytea NOT NULL,

	PRIMARY KEY (our_jid, chat_id, sender_id),
	FOREIGN KEY (our_jid) REFERENCES whatsmeow_device(jid) ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE TABLE whatsmeow_app_state_sync_keys (
	jid         TEXT,
	key_id      bytea,
	key_data    bytea  NOT NULL,
	timestamp   BIGINT NOT NULL,
	fingerprint bytea  NOT NULL,

	PRIMARY KEY (jid, key_id),
	FOREIGN KEY (jid) REFERENCES whatsmeow_device(jid) ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE TABLE whatsmeow_app_state_version (
	jid     TEXT,
	name    TEXT,
	version BIGINT NOT NULL,
	hash    bytea  NOT NULL CHECK ( length(hash) = 128 ),

	PRIMARY KEY (jid, name),
	FOREIGN KEY (jid) REFERENCES whatsmeow_device(jid) ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE TABLE whatsmeow_app_state_mutation_macs (
	jid       TEXT,
	name      TEXT,
	version   BIGINT,
	index_mac bytea          CHECK ( length(index_mac) = 32 ),
	value_mac bytea NOT NULL CHECK ( length(value_mac) = 32 ),

	PRIMARY KEY (jid, name, version, index_mac),
	FOREIGN KEY (jid, name) REFERENCES whatsmeow_app_state_version(jid, name) ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE TABLE whatsmeow_contacts (
	our_jid        TEXT,
	their_jid      TEXT,
	first_name     TEXT,
	full_name      TEXT,
	push_name      TEXT,
	business_name  TEXT,
	redacted_phone TEXT,

	PRIMARY KEY (our_jid, their_jid),
	FOREIGN KEY (our_jid) REFERENCES whatsmeow_device(jid) ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE TABLE whatsmeow_chat_settings (
	our_jid       TEXT,
	chat_jid      TEXT,
	muted_until   BIGINT  NOT NULL DEFAULT 0,
	pinned        BOOLEAN NOT NULL DEFAULT false,
	archived      BOOLEAN NOT NULL DEFAULT false,

	PRIMARY KEY (our_jid, chat_jid),
	FOREIGN KEY (our_jid) REFERENCES whatsmeow_device(jid) ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE TABLE whatsmeow_message_secrets (
	our_jid    TEXT,
	chat_jid   TEXT,
	sender_jid TEXT,
	message_id TEXT,
	key        bytea NOT NULL,

	PRIMARY KEY (our_jid, chat_jid, sender_jid, message_id),
	FOREIGN KEY (our_jid) REFERENCES whatsmeow_device(jid) ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE TABLE whatsmeow_privacy_tokens (
	our_jid          TEXT,
	their_jid        TEXT,
	token            bytea  NOT NULL,
	timestamp        BIGINT NOT NULL,
	sender_timestamp BIGINT,
	PRIMARY KEY (our_jid, their_jid)
);
CREATE TABLE whatsmeow_nct_salt (
	our_jid TEXT PRIMARY KEY,
	salt    bytea NOT NULL,
	FOREIGN KEY (our_jid) REFERENCES whatsmeow_device(jid) ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE TABLE whatsmeow_lid_map (
	lid TEXT PRIMARY KEY,
	pn  TEXT UNIQUE NOT NULL
);
CREATE TABLE whatsmeow_event_buffer (
	our_jid          TEXT   NOT NULL,
	ciphertext_hash  bytea  NOT NULL CHECK ( length(ciphertext_hash) = 32 ),
	plaintext        bytea,
	server_timestamp BIGINT NOT NULL,
	insert_timestamp BIGINT NOT NULL,
	PRIMARY KEY (our_jid, ciphertext_hash),
	FOREIGN KEY (our_jid) REFERENCES whatsmeow_device(jid) ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE TABLE whatsmeow_retry_buffer (
	our_jid    TEXT   NOT NULL,
	chat_jid   TEXT   NOT NULL,
	message_id TEXT   NOT NULL,
	format     TEXT   NOT NULL,
	plaintext  bytea  NOT NULL,
	timestamp  BIGINT NOT NULL,

	PRIMARY KEY (our_jid, chat_jid, message_id),
	FOREIGN KEY (our_jid) REFERENCES whatsmeow_device(jid) ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE TABLE whatsapp_version (version INTEGER, compat INTEGER);
INSERT INTO whatsapp_version VALUES(10,3);
CREATE TABLE whatsapp_poll_option_id (
    bridge_id TEXT  NOT NULL,
    msg_mxid  TEXT  NOT NULL,
    opt_id    TEXT  NOT NULL,
    opt_hash  bytea NOT NULL CHECK ( length(opt_hash) = 32 ),

    PRIMARY KEY (bridge_id, msg_mxid, opt_id),
    CONSTRAINT whatsapp_poll_option_unique_hash UNIQUE (bridge_id, msg_mxid, opt_hash),
    CONSTRAINT message_mxid_fkey FOREIGN KEY (bridge_id, msg_mxid)
        REFERENCES message (bridge_id, mxid) ON DELETE CASCADE ON UPDATE CASCADE
);
INSERT INTO whatsapp_poll_option_id VALUES('telephone-whatsapp','$8591d93c0c74ea5e177736f81e55b84e4d732c888c5dc346510746752a3ca393:telephone.local','option-1',X'0000000000000000000000000000000000000000000000000000000000000000');
CREATE TABLE whatsapp_history_sync_conversation (
    bridge_id                    TEXT    NOT NULL,
    user_login_id                TEXT    NOT NULL,
    chat_jid                     TEXT    NOT NULL,

    last_message_timestamp       BIGINT,
    archived                     BOOLEAN,
    pinned                       BOOLEAN,
    mute_end_time                BIGINT,
    end_of_history_transfer_type INTEGER,
    ephemeral_expiration         INTEGER,
    ephemeral_setting_timestamp  BIGINT,
    marked_as_unread             BOOLEAN,
    unread_count                 INTEGER,
    synced_login_ts              BIGINT,

    PRIMARY KEY (bridge_id, user_login_id, chat_jid),
    CONSTRAINT whatsapp_history_sync_conversation_user_login_fkey FOREIGN KEY (bridge_id, user_login_id)
        REFERENCES user_login (bridge_id, id) ON UPDATE CASCADE ON DELETE CASCADE
);
INSERT INTO whatsapp_history_sync_conversation VALUES('telephone-whatsapp','60123456789','60111111111@s.whatsapp.net',NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,2,NULL);
CREATE TABLE whatsapp_history_sync_message (
    bridge_id     TEXT   NOT NULL,
    user_login_id TEXT   NOT NULL,
    chat_jid      TEXT   NOT NULL,
    sender_jid    TEXT   NOT NULL,
    message_id    TEXT   NOT NULL,
    timestamp     BIGINT NOT NULL,
    data          bytea  NOT NULL,
    inserted_time BIGINT NOT NULL,

    PRIMARY KEY (bridge_id, user_login_id, chat_jid, sender_jid, message_id),
    CONSTRAINT whatsapp_history_sync_message_user_login_fkey FOREIGN KEY (bridge_id, user_login_id)
        REFERENCES user_login (bridge_id, id) ON UPDATE CASCADE ON DELETE CASCADE,
    CONSTRAINT whatsapp_history_sync_message_conversation_fkey FOREIGN KEY (bridge_id, user_login_id, chat_jid)
        REFERENCES whatsapp_history_sync_conversation (bridge_id, user_login_id, chat_jid) ON UPDATE CASCADE ON DELETE CASCADE
);
INSERT INTO whatsapp_history_sync_message VALUES('telephone-whatsapp','60123456789','60111111111@s.whatsapp.net','60111111111@s.whatsapp.net','3EB0HIST0001',1,X'00',1);
CREATE TABLE whatsapp_media_backfill_request (
    bridge_id       TEXT    NOT NULL,
    user_login_id   TEXT    NOT NULL,
    message_id      TEXT    NOT NULL,
    _part_id        TEXT    NOT NULL DEFAULT '',

    portal_id       TEXT    NOT NULL,
    portal_receiver TEXT    NOT NULL,

    media_key       bytea,
    status          INTEGER NOT NULL,
    error           TEXT    NOT NULL,

    PRIMARY KEY (bridge_id, user_login_id, message_id),
    CONSTRAINT whatsapp_media_backfill_request_user_login_fkey FOREIGN KEY (bridge_id, user_login_id)
        REFERENCES user_login (bridge_id, id) ON UPDATE CASCADE ON DELETE CASCADE,
    CONSTRAINT whatsapp_media_backfill_request_portal_fkey FOREIGN KEY (bridge_id, portal_id, portal_receiver)
        REFERENCES portal (bridge_id, id, receiver) ON UPDATE CASCADE ON DELETE CASCADE,
    CONSTRAINT whatsapp_media_backfill_request_message_fkey FOREIGN KEY (bridge_id, portal_receiver, message_id, _part_id)
        REFERENCES message (bridge_id, room_receiver, id, part_id) ON UPDATE CASCADE ON DELETE CASCADE
);
INSERT INTO whatsapp_media_backfill_request VALUES('telephone-whatsapp','60123456789','60111111111@s.whatsapp.net:60111111111@s.whatsapp.net:3EB0AAAA000000000001','','60111111111@s.whatsapp.net','60123456789',NULL,0,'');
CREATE TABLE whatsapp_history_sync_notification (
	rowid         INTEGER PRIMARY KEY,

    bridge_id     TEXT  NOT NULL,
    user_login_id TEXT  NOT NULL,
    data          bytea NOT NULL,

    CONSTRAINT whatsapp_history_sync_notification_user_login_fkey FOREIGN KEY (bridge_id, user_login_id)
        REFERENCES user_login (bridge_id, id) ON UPDATE CASCADE ON DELETE CASCADE
);
INSERT INTO whatsapp_history_sync_notification VALUES(1,'telephone-whatsapp','60123456789',X'00');
CREATE TABLE whatsapp_avatar_cache (
    entity_jid  TEXT    NOT NULL,
    avatar_id   TEXT    NOT NULL,
    direct_path TEXT    NOT NULL,
    expiry      BIGINT  NOT NULL,
    gone        BOOLEAN NOT NULL DEFAULT false,

    PRIMARY KEY (entity_jid, avatar_id)
);
INSERT INTO sqlite_sequence VALUES('local_status',1);
INSERT INTO sqlite_sequence VALUES('local_event',4);
INSERT INTO sqlite_sequence VALUES('local_whatsapp_history_notice',1);
INSERT INTO sqlite_sequence VALUES('local_upload_window',1);
INSERT INTO sqlite_sequence VALUES('local_paid_prep_scope',1);
CREATE TRIGGER local_paid_upload_terminal_immutable BEFORE UPDATE ON local_paid_upload_terminal
BEGIN SELECT RAISE(ABORT,'Accepted upload history is immutable'); END;
CREATE TRIGGER local_send_positive_sequence BEFORE INSERT ON local_send_outbox
WHEN NEW.send_sequence<=0 BEGIN SELECT RAISE(ABORT,'send ordinal must be positive'); END;
CREATE INDEX local_event_account_sequence
			ON local_event(network, account_id, sequence);
CREATE UNIQUE INDEX local_history_one_active_request_per_chat
	ON local_history_request (network, account_id, portal_id)
	WHERE status IN ('queued', 'running', 'waiting_for_source');
CREATE INDEX local_history_request_latest
	ON local_history_request (network, account_id, portal_id, created_at DESC, request_id DESC);
CREATE INDEX local_message_removal_account_sequence
    ON local_message_removal(network, account_id, sequence);
CREATE INDEX local_upload_window_account_id
    ON local_upload_window(connection_id, network, account_id, window_id);
CREATE INDEX local_paid_upload_reservation ON local_paid_upload_batch(reservation_id);
CREATE INDEX local_event_chat_sequence
    ON local_event(network, account_id, portal_id, receiver_id, sequence);
CREATE INDEX local_message_removal_chat_sequence
    ON local_message_removal(network, account_id, portal_id, receiver_id, sequence);
CREATE INDEX local_context_time_chat_order
    ON local_context_time_index(network,account_id,portal_id,receiver_id,valid,source_time_order,sequence);
CREATE UNIQUE INDEX local_account_lineage_exact_epoch
    ON local_account_lineage(network, account_id, epoch);
CREATE INDEX local_whatsapp_history_notice_order
    ON local_whatsapp_history_notice(network, account_id, id);
CREATE UNIQUE INDEX local_send_sequence_unique ON local_send_outbox(send_sequence);
CREATE INDEX local_send_chat_page ON local_send_outbox(network,account_id,json_extract(payload,'$.PortalID'),send_sequence DESC);
CREATE UNIQUE INDEX portal_bridge_mxid_idx ON portal (bridge_id, mxid);
CREATE INDEX portal_parent_idx ON portal (bridge_id, parent_id, parent_receiver);
CREATE INDEX message_room_idx ON message (bridge_id, room_id, room_receiver);
CREATE INDEX disappearing_message_portal_idx ON disappearing_message (bridge_id, mx_room);
CREATE INDEX reaction_room_idx ON reaction (bridge_id, room_id, room_receiver);
CREATE INDEX user_portal_login_idx ON user_portal (bridge_id, login_id);
CREATE INDEX user_portal_portal_idx ON user_portal (bridge_id, portal_id, portal_receiver);
CREATE INDEX idx_whatsmeow_privacy_tokens_our_jid_timestamp
ON whatsmeow_privacy_tokens (our_jid, timestamp);
CREATE INDEX whatsmeow_retry_buffer_timestamp_idx ON whatsmeow_retry_buffer (our_jid, timestamp);
CREATE INDEX whatsapp_media_backfill_request_portal_idx ON whatsapp_media_backfill_request (bridge_id, portal_id, portal_receiver);
CREATE INDEX whatsapp_media_backfill_request_message_idx ON whatsapp_media_backfill_request (bridge_id, portal_receiver, message_id, _part_id);
CREATE INDEX whatsapp_history_sync_notification_login_idx ON whatsapp_history_sync_notification (bridge_id, user_login_id);
COMMIT;
