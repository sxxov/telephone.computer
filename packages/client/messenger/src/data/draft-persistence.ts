import { SendFile, SendLocation } from "@common/contracts/native/send";
import {
  canonicalChatKey,
  OpaqueId,
  SafeNonnegativeRevision,
  SourceMessageRef,
  SourceNetwork,
  type CanonicalChatRef,
} from "@common/contracts/source";
import { type } from "arktype";
import type { SqliteConnection } from "../db/sqlite";
import type { ComposerDraft, DraftEntry } from "./drafts";

export interface DraftPersistence {
  load(): Promise<readonly { key: unknown; body: unknown }[]>;
  save(key: string, draft: r<ComposerDraft>): Promise<void>;
  remove(key: string): Promise<void>;
}

const StoredOutcome = type({
  "+": "reject",
  kind: "'saved'",
  status:
    "'source_confirmed' | 'retryable_failure' | 'permanent_failure' | 'outcome_unknown'",
  dispatchStarted: "boolean",
}).or({ "+": "reject", kind: "'refused'" });

const StoredAttachment = type({ "+": "reject", file: SendFile }).or({
  "+": "reject",
  location: SendLocation,
});

const StoredSend = type({
  "+": "reject",
  commandId: OpaqueId,
  text: "string",
  "replyTo?": SourceMessageRef,
  "attachment?": StoredAttachment,
  draftRevision: SafeNonnegativeRevision,
  viewRevision: SafeNonnegativeRevision,
  activeGroupId: "string | null",
  "outcome?": StoredOutcome,
});

const StoredDraft = type({
  "+": "reject",
  text: "string",
  "lines?": {
    "+": "reject",
    text: "string",
    width: "number > 0",
    fontScale: "number > 0",
    count: "number.integer >= 1",
  },
  revision: SafeNonnegativeRevision,
  activeGroupId: "string | null",
  viewRevision: SafeNonnegativeRevision,
  "replyTo?": SourceMessageRef,
  "attachment?": StoredAttachment,
  "send?": StoredSend,
});
const StoredKey = type(["string > 0", "string"]);
const StoredChatKey = type([
  SourceNetwork,
  OpaqueId,
  OpaqueId.or("null"),
  OpaqueId,
]);

function parseChat(stored: string): CanonicalChatRef | null {
  const chat: unknown = JSON.parse(stored);
  if (!StoredChatKey.allows(chat)) return null;
  return {
    network: chat[0],
    accountId: chat[1],
    ...(chat[2] === null ? {} : { realmId: chat[2] }),
    conversationId: chat[3],
  };
}

/** Both of a draft's reply references name its own chat. */
function repliesInChat(draft: r<ComposerDraft>, chatKey: string): boolean {
  return [draft.replyTo, draft.send?.replyTo].every(
    (reply: r<SourceMessageRef> | undefined) =>
      reply === undefined || canonicalChatKey(reply.chat) === chatKey,
  );
}

/** One stored row as a draft, or null when the row is not one. */
export function parseStoredDraft(
  row: r<{ key: unknown; body: unknown }>,
): { key: string; entry: DraftEntry } | null {
  if (typeof row.key !== "string" || typeof row.body !== "string") return null;
  try {
    const key: unknown = JSON.parse(row.key);
    const draft: unknown = JSON.parse(row.body);
    if (!StoredKey.allows(key) || !StoredDraft.allows(draft)) return null;
    const chat = parseChat(key[1]);
    if (
      chat === null ||
      key[1] !== canonicalChatKey(chat) ||
      row.key !== JSON.stringify(key) ||
      !repliesInChat(draft, key[1])
    )
      return null;
    return { key: row.key, entry: { owner: key[0], chat, draft } };
  } catch (error) {
    if (error instanceof SyntaxError) return null;
    throw error;
  }
}

export class SQLiteDraftPersistence implements DraftPersistence {
  readonly #db: SqliteConnection;

  constructor(db: SqliteConnection) {
    this.#db = db;
  }

  async load(): Promise<readonly { key: unknown; body: unknown }[]> {
    return this.#db.getAllAsync<{ key: unknown; body: unknown }>(
      "SELECT draft_key AS key, body FROM composer_drafts",
    );
  }

  async save(key: string, draft: r<ComposerDraft>): Promise<void> {
    await this.#db.runAsync(
      `INSERT INTO composer_drafts (draft_key, body, updated_at)
        VALUES (?, ?, ?)
        ON CONFLICT(draft_key) DO UPDATE SET
          body = excluded.body, updated_at = excluded.updated_at`,
      key,
      JSON.stringify(draft),
      new Date().toISOString(),
    );
  }

  async remove(key: string): Promise<void> {
    await this.#db.runAsync(
      "DELETE FROM composer_drafts WHERE draft_key = ?",
      key,
    );
  }
}
