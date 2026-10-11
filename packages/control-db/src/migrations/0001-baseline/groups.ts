import { sql } from "kysely";

export const groupsStatements = [
  sql`CREATE TABLE groups (
    id TEXT NOT NULL PRIMARY KEY,
    status TEXT NOT NULL CHECK (status IN ('provisioning', 'active', 'paused', 'expired')),
    name TEXT NOT NULL CHECK (length(name) > 0),
    owner_tenant_id TEXT NOT NULL CHECK (length(owner_tenant_id) > 0),
    access_epoch INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  )`,
  sql`CREATE TABLE group_members (
    group_id TEXT NOT NULL REFERENCES groups (id) ON DELETE CASCADE,
    tenant_id TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('owner', 'admin', 'member')),
    joined_at INTEGER NOT NULL,
    PRIMARY KEY (group_id, tenant_id)
  )`,
  sql`CREATE TABLE group_assignments (
    id TEXT NOT NULL PRIMARY KEY,
    group_id TEXT NOT NULL REFERENCES groups (id) ON DELETE CASCADE,
    owner_tenant_id TEXT NOT NULL,
    mode TEXT NOT NULL CHECK (mode IN ('chat', 'select_all')),
    chat_key TEXT,
    created_at INTEGER NOT NULL,
    CHECK ((mode = 'chat' AND chat_key IS NOT NULL)
      OR (mode = 'select_all' AND chat_key IS NULL))
  )`,
  sql`CREATE UNIQUE INDEX group_assignments_chat_unique
    ON group_assignments (group_id, owner_tenant_id, chat_key)
    WHERE mode = 'chat'`,
  sql`CREATE UNIQUE INDEX group_assignments_select_all_unique
    ON group_assignments (group_id, owner_tenant_id)
    WHERE mode = 'select_all'`,
  sql`CREATE TABLE pilot_grants (
    id TEXT NOT NULL PRIMARY KEY,
    tenant_id TEXT NOT NULL,
    issued_at INTEGER NOT NULL,
    consumed_group_id TEXT UNIQUE REFERENCES groups (id)
  )`,
  sql`CREATE INDEX pilot_grants_available
    ON pilot_grants (tenant_id, issued_at, id)
    WHERE consumed_group_id IS NULL`,
  sql`CREATE TABLE entitlements (
    group_id TEXT NOT NULL PRIMARY KEY REFERENCES groups (id) ON DELETE CASCADE,
    grant_id TEXT NOT NULL UNIQUE REFERENCES pilot_grants (id),
    active INTEGER NOT NULL CHECK (active IN (0, 1)),
    activated_at INTEGER NOT NULL
  )`,
];
