import { TENANT_STATEMENT_MAX_PARAMETERS } from "@server/common/tenant-db/limits";
import {
  insertSourceMessages,
  readCommittedSources,
  sourceRefId,
} from "@server/common/tenant-db/queries/sources";
import { runTenantBatch } from "@server/common/tenant-db/queries/statements";
import { expect, test } from "bun:test";
import { makeTenantDb } from "../../../support/tenant-db-fixture";

const CHAT = "c".repeat(64);
const OTHER_CHAT = "d".repeat(64);

function source(sourceMessageId: string, revision = "original") {
  return {
    sourceMessageId,
    revision,
    sentAt: "2026-10-01T00:00:00.000Z",
    senderRef: "a".repeat(64),
    contentDigest: "b".repeat(64),
  };
}

test("a source status read answers each revision the chat's tenant holds, whatever its status, in order", async () => {
  const tenant = await makeTenantDb();
  try {
    await tenant.write(async (_db, client) => {
      await runTenantBatch(client, [
        ...insertSourceMessages(CHAT, [
          source("m1"),
          source("m2"),
          source("m3", "r-1"),
        ]),
        ...insertSourceMessages(OTHER_CHAT, [source("m4")]),
      ]);
      // A delete's tombstone and an edited revision count: neither is extracted again.
      await client.execute({
        sql: "UPDATE source_messages SET status = ? WHERE id = ?",
        args: ["deleted", sourceRefId(CHAT, "m2", "original")],
      });
      await client.execute({
        sql: "UPDATE source_messages SET status = ? WHERE id = ?",
        args: ["edited", sourceRefId(CHAT, "m3", "r-1")],
      });
    });
    const asked = [
      { sourceMessageId: "m1", revision: "original" },
      { sourceMessageId: "m1", revision: "r-2" },
      { sourceMessageId: "m2", revision: "original" },
      { sourceMessageId: "m3", revision: "r-1" },
      // Another chat's message with the same id is not this chat's.
      { sourceMessageId: "m4", revision: "original" },
      { sourceMessageId: "m5", revision: "original" },
      { sourceMessageId: "m1", revision: "original" },
    ];
    expect(
      await tenant.read((db) => readCommittedSources(db, CHAT, asked)),
    ).toEqual([true, false, true, true, false, false, true]);
    expect(
      await tenant.read((db) => readCommittedSources(db, OTHER_CHAT, asked)),
    ).toEqual([false, false, false, false, true, false, false]);
  } finally {
    await tenant.cleanup();
  }
});

test("a source status read past one statement's parameters reads in bounded statements", async () => {
  const tenant = await makeTenantDb();
  try {
    const count = TENANT_STATEMENT_MAX_PARAMETERS + 500;
    const ids = Array.from({ length: count }, (_, index) => `m${index}`);
    await tenant.write((_db, client) =>
      runTenantBatch(
        client,
        insertSourceMessages(
          CHAT,
          ids.filter((_, index) => index % 3 === 0).map((id) => source(id)),
        ),
      ),
    );
    const answers = await tenant.read((db) =>
      readCommittedSources(
        db,
        CHAT,
        ids.map((id) => ({ sourceMessageId: id, revision: "original" })),
      ),
    );
    expect(answers).toEqual(ids.map((_, index) => index % 3 === 0));
  } finally {
    await tenant.cleanup();
  }
});
