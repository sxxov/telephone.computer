-- v10: Keep paid-chat preparation inert and local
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
CREATE TABLE local_paid_prep_member (
    scope_id INTEGER NOT NULL,
    window_id INTEGER NOT NULL,
    sequence INTEGER NOT NULL CHECK (typeof(sequence)='integer' AND sequence>0),
    kind TEXT NOT NULL CHECK (kind IN ('event','removal')),
    event_id TEXT NOT NULL CHECK (length(CAST(event_id AS BLOB)) BETWEEN 1 AND 256 AND instr(event_id,char(0))=0),
    disposition TEXT NOT NULL CHECK (disposition IN ('selected_candidate','deferred_lineage','deferred_other_chat')),
    PRIMARY KEY (scope_id,window_id,sequence),
    UNIQUE (scope_id,window_id,kind,event_id),
    FOREIGN KEY (scope_id,window_id) REFERENCES local_paid_prep_window(scope_id,window_id) ON DELETE RESTRICT
);
