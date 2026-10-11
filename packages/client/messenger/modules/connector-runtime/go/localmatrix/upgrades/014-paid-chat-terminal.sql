-- v14: Preserve exact accepted producer obligations (compatibility 14)
CREATE TABLE local_paid_upload_terminal (
    batch_id TEXT PRIMARY KEY REFERENCES local_paid_upload_batch(batch_id),
    lookup_binding BLOB NOT NULL CHECK(typeof(lookup_binding)='blob' AND length(lookup_binding) BETWEEN 1 AND 262144),
    upload_binding BLOB NOT NULL CHECK(typeof(upload_binding)='blob' AND length(upload_binding) BETWEEN 1 AND 262144),
    member_binding BLOB NOT NULL CHECK(typeof(member_binding)='blob' AND length(member_binding) BETWEEN 1 AND 262144),
    terminal_payload TEXT NOT NULL CHECK(length(CAST(terminal_payload AS BLOB)) BETWEEN 1 AND 4096),
    acceptance_id TEXT NOT NULL CHECK(length(acceptance_id)=64 AND acceptance_id NOT GLOB '*[^0-9a-f]*'),
    acceptance_digest TEXT NOT NULL CHECK(length(acceptance_digest)=64 AND acceptance_digest NOT GLOB '*[^0-9a-f]*')
);
CREATE TRIGGER local_paid_upload_terminal_immutable BEFORE UPDATE ON local_paid_upload_terminal
BEGIN SELECT RAISE(ABORT,'Accepted upload history is immutable'); END;
