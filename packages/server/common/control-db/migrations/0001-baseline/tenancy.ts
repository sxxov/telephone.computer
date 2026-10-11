import { sql } from "kysely";

export const tenancyStatements = [
  sql`CREATE TABLE tenants (
    user_id TEXT NOT NULL PRIMARY KEY,
    db_name TEXT NOT NULL UNIQUE,
    db_host TEXT,
    schema_version INTEGER,
    state TEXT NOT NULL CHECK (state IN ('pending', 'ready', 'failed'))
  )`,
  sql`CREATE TABLE devices (
    id TEXT PRIMARY KEY NOT NULL CHECK (length(id) BETWEEN 1 AND 256),
    user_id TEXT NOT NULL REFERENCES "user" (id) ON DELETE CASCADE,
    installation_id TEXT NOT NULL CHECK (length(installation_id) BETWEEN 1 AND 256),
    created_at INTEGER NOT NULL,
    revoked_at INTEGER,
    UNIQUE (user_id, installation_id)
  )`,
  sql`CREATE TABLE source_accounts (
    id TEXT PRIMARY KEY NOT NULL CHECK (length(id) BETWEEN 1 AND 256),
    user_id TEXT NOT NULL REFERENCES "user" (id) ON DELETE CASCADE,
    network TEXT NOT NULL CHECK (network IN ('whatsapp', 'instagram', 'facebook_messenger')),
    account_id TEXT NOT NULL CHECK (length(account_id) BETWEEN 1 AND 256),
    UNIQUE (user_id, network, account_id),
    UNIQUE (user_id, id),
    UNIQUE (user_id, id, network, account_id)
  )`,
  sql`CREATE TABLE chats (
    id TEXT NOT NULL PRIMARY KEY,
    owner_tenant_id TEXT NOT NULL,
    chat_key TEXT NOT NULL,
    network TEXT NOT NULL CHECK (network IN ('whatsapp', 'instagram', 'facebook_messenger')),
    account_id TEXT NOT NULL,
    realm_id TEXT,
    conversation_id TEXT NOT NULL,
    UNIQUE (owner_tenant_id, chat_key)
  )`,
];
