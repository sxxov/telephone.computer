import { makeTempDir } from "../../../tests/support/tmp.js";
import { afterEach, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { join } from "node:path";

import { Kysely } from "kysely";

import type { SourceMessageRef } from "../../../packages/contracts/src/source.js";
import { readGroupCandidateWindow } from "../../packages/memory/src/retrieve.js";
import {
  assembleSuggestionContext,
  type AdmittedSourceContext,
} from "../../packages/suggest/src/context.js";
import {
  generateOpenAISuggestion,
  OPENAI_SUGGESTION_EFFORT,
  OPENAI_SUGGESTION_MODEL,
  OPENAI_SUGGESTION_PROMPT,
} from "../../packages/suggest/src/openai-responses.js";
import {
  publishSuggestion,
  readSuggestion,
  reserveSuggestion,
  type ResolvedSuggestionTarget,
} from "../../packages/suggest/src/cache.js";
import {
  applyFencedSourceChange,
  prepareSourceCacheBarrier,
} from "../../packages/suggest/src/source-invalidation.js";
import {
  migrateControl,
  migrateTenant,
} from "../../packages/storage/src/migrate.js";
import {
  openControlDatabase,
  revokeAssignment,
  type ControlSchema,
} from "../../packages/storage/src/control.js";
import {
  claimTenantIdentity,
  openTenantDatabase,
  TenantWriter,
  type TenantSchema,
} from "../../packages/storage/src/tenant.js";
import {
  canonicalChatKey,
  sourceParentKey,
  sourcePartKey,
  type CanonicalChatRef,
} from "../../../packages/contracts/src/source.js";

const controlDatabases: Kysely<ControlSchema>[] = [];
const tenantWriters: TenantWriter[] = [];
const directories: string[] = [];

afterEach(async () => {
  for (const writer of tenantWriters) await writer.close();
  for (const db of controlDatabases) await db.destroy();
  for (const directory of directories) {
    rmSync(directory, { recursive: true, force: true });
  }
  tenantWriters.length = 0;
  controlDatabases.length = 0;
  directories.length = 0;
});

interface OwnerFixture {
  tenantId: string;
  databaseName: string;
  chat: CanonicalChatRef;
  chatKey: string;
  db: Kysely<TenantSchema>;
  sourceRefId: string;
  writer: TenantWriter;
}

interface SuggestionFixture {
  controlDb: Kysely<ControlSchema>;
  owners: Map<string, OwnerFixture>;
  resolveTenant: (
    ownerTenantId: r<string>,
    databaseName: r<string>,
  ) => Promise<Kysely<TenantSchema>>;
}

async function openFixture(): Promise<SuggestionFixture> {
  const directory = await makeTempDir("telephone-suggestion-kernel-");
  directories.push(directory);
  const controlDb = await openControlDatabase(
    `file:${join(directory, "control.db")}`,
  );
  controlDatabases.push(controlDb);
  await migrateControl(controlDb);
  const fixture: SuggestionFixture = {
    controlDb,
    owners: new Map<string, OwnerFixture>(),
    resolveTenant: async (
      ownerTenantId: r<string>,
      databaseName: r<string>,
    ) => {
      const owner = fixture.owners.get(ownerTenantId);
      if (owner === undefined || owner.databaseName !== databaseName) {
        throw new Error("Unknown synthetic tenant database");
      }
      return owner.db;
    },
  };

  for (const tenantId of ["owner-a", "owner-b"]) {
    const databaseName = `database-${tenantId}`;
    const db = await openTenantDatabase(
      `file:${join(directory, `${tenantId}.db`)}`,
    );
    const writer = new TenantWriter(db);
    tenantWriters.push(writer);
    await migrateTenant(db);
    await claimTenantIdentity(db, tenantId, databaseName);

    const chat: CanonicalChatRef = {
      network: "whatsapp",
      accountId: `account-${tenantId}`,
      conversationId: `conversation-${tenantId}`,
    };
    const chatKey = canonicalChatKey(chat);
    const source = {
      chat,
      messageId: "synthetic-shared-message",
      revisionId: `source-revision-${tenantId}`,
    } satisfies SourceMessageRef;
    const sourceRefId = `source-ref-${tenantId}`;
    const changedAt = "2026-09-29T00:00:00.000Z";
    const messageKey = sourcePartKey(source);
    const parentKey = sourceParentKey(source);

    await db
      .insertInto("source_refs")
      .values({
        id: sourceRefId,
        message_key: messageKey,
        parent_key: parentKey,
        part_present: 0,
        part_id: null,
        status: "present",
        connection_id: `connection-${tenantId}`,
        network: chat.network,
        account_id: chat.accountId,
        realm_id: null,
        conversation_id: chat.conversationId,
        message_id: source.messageId,
        revision_id: source.revisionId ?? null,
        observed_at: changedAt,
      })
      .execute();
    await db
      .insertInto("source_heads")
      .values({ message_key: messageKey, current_source_ref_id: sourceRefId })
      .execute();
    await db
      .insertInto("source_parent_heads")
      .values({
        parent_key: parentKey,
        status: "active",
        generation: 1,
        revision_id: source.revisionId ?? null,
        changed_at: changedAt,
        original_message_at: changedAt,
      })
      .execute();
    expect(
      await writer.commitMemory({
        jobKey: `job-${tenantId}`,
        receiptId: `receipt-${tenantId}`,
        fundingGroupId: "group-a",
        workerFence: 0,
        memory: {
          id: `memory-${tenantId}`,
          connectionId: `connection-${tenantId}`,
          network: chat.network,
          accountId: chat.accountId,
          realmId: null,
          conversationId: chat.conversationId,
          content: `Synthetic cited memory from ${tenantId}`,
          recordedAt: "2026-09-29T00:01:00.000Z",
          sourceStartAt: changedAt,
          sourceEndAt: "2026-09-30T00:00:00.000Z",
          extractionVersion: "synthetic-extractor-v1",
        },
        sourceRefIds: [sourceRefId],
        calendarEntries: [],
      }),
    ).toEqual({ kind: "committed", receiptId: `receipt-${tenantId}` });

    fixture.owners.set(tenantId, {
      tenantId,
      databaseName,
      chat,
      chatKey,
      db,
      sourceRefId,
      writer,
    });
  }

  const now = "2026-09-29T00:00:00.000Z";
  await controlDb
    .insertInto("tenants")
    .values(
      [...fixture.owners.values()].map((owner: r<OwnerFixture>) => ({
        tenant_id: owner.tenantId,
        database_name: owner.databaseName,
        schema_version: 5,
        ready: 1,
        updated_at: now,
      })),
    )
    .execute();
  await controlDb
    .insertInto("paid_groups")
    .values({
      id: "group-a",
      status: "active",
      name: "Synthetic suggestion group",
      owner_tenant_id: "owner-a",
      access_revision: 0,
      created_at: now,
    })
    .execute();
  await controlDb
    .insertInto("pilot_creation_grants")
    .values({
      id: "grant-a",
      tenant_id: "owner-a",
      issued_at: now,
      consumed_group_id: "group-a",
    })
    .execute();
  await controlDb
    .insertInto("group_entitlements")
    .values({
      group_id: "group-a",
      grant_id: "grant-a",
      active: 1,
      activated_at: now,
    })
    .execute();
  await controlDb
    .insertInto("memberships")
    .values([
      { group_id: "group-a", tenant_id: "owner-a", active: 1, role: "owner" },
      { group_id: "group-a", tenant_id: "owner-b", active: 1, role: "member" },
    ])
    .execute();
  for (const owner of fixture.owners.values()) {
    await controlDb
      .insertInto("owner_chat_bindings")
      .values({
        owner_tenant_id: owner.tenantId,
        chat_key: owner.chatKey,
        network: owner.chat.network,
        account_id: owner.chat.accountId,
        realm_id: null,
        conversation_id: owner.chat.conversationId,
      })
      .execute();
    await controlDb
      .insertInto("chat_assignments")
      .values({
        id: `assignment-${owner.tenantId}`,
        group_id: "group-a",
        owner_tenant_id: owner.tenantId,
        chat_key: owner.chatKey,
        active: 1,
        epoch: 1,
      })
      .execute();
  }

  return fixture;
}

test("candidate context publishes one shared suggestion and source or assignment changes deny it", async () => {
  const fixture = await openFixture();
  const owners = [...fixture.owners.values()];
  if (owners.length !== 2) throw new Error("Expected two synthetic owners");
  const sourceOwner = owners[0];
  const secondOwner = owners[1];
  if (sourceOwner === undefined || secondOwner === undefined) {
    throw new Error("Synthetic owner fixture is incomplete");
  }

  const source: SourceMessageRef = {
    chat: sourceOwner.chat,
    messageId: "synthetic-shared-message",
    revisionId: "source-revision-owner-a",
  };
  const target: ResolvedSuggestionTarget = {
    groupId: "group-a",
    targetKey: "v1:synthetic-shared-whatsapp-message",
    mappings: owners.map((owner: r<OwnerFixture>) => ({
      ownerTenantId: owner.tenantId,
      chatKey: owner.chatKey,
      sourceRefId: owner.sourceRefId,
    })),
    sourceRevision: "source-revision-owner-a",
    contextRevision: "synthetic-context-v1",
    memoryRevision: "synthetic-memory-v1",
    modelRevision: `${OPENAI_SUGGESTION_MODEL}:${OPENAI_SUGGESTION_EFFORT}`,
    promptRevision: OPENAI_SUGGESTION_PROMPT,
    replyLanguage: "en",
  };
  const sourceContext: AdmittedSourceContext = {
    actorTenantId: sourceOwner.tenantId,
    groupId: "group-a",
    accessRevision: 0,
    ownerTenantId: sourceOwner.tenantId,
    sourceRefId: sourceOwner.sourceRefId,
    targetKey: target.targetKey,
    target: source,
    sourceRevision: target.sourceRevision,
    contextRevision: target.contextRevision,
    requestId: "synthetic-request-1",
    reservationId: "synthetic-reservation-1",
    workerFence: "synthetic-worker-fence-1",
    deadlineAtMs: 10_000,
    sourceStatus: "active",
    observedAt: "2026-09-29T00:00:00.000Z",
    text: "Synthetic target message",
    replies: [
      {
        source: {
          chat: sourceOwner.chat,
          messageId: "synthetic-reply-message",
        },
        replyTo: source,
        observedAt: "2026-09-29T00:00:01.000Z",
        text: "Synthetic explicit reply",
      },
    ],
  };

  const reservation = await reserveSuggestion(
    fixture.controlDb,
    sourceOwner.tenantId,
    target,
  );
  expect(reservation.kind).toBe("reserved");
  if (reservation.kind !== "reserved") return;

  const candidateWindow = await readGroupCandidateWindow(
    fixture.controlDb,
    fixture.resolveTenant,
    sourceOwner.tenantId,
    "group-a",
  );
  expect(candidateWindow.kind).toBe("candidates");
  if (candidateWindow.kind !== "candidates") return;
  expect(candidateWindow.candidates).toHaveLength(2);
  expect(candidateWindow.coverage.unavailableChats).toBe(0);
  expect(candidateWindow.coverage.unvisitedChats).toBe(0);
  expect(candidateWindow.coverage.furtherMemoryPages).toBe(0);
  expect(candidateWindow.scope.accessRevision).toBe(
    reservation.reservation.accessRevision,
  );
  expect(sourceContext.accessRevision).toBe(
    reservation.reservation.accessRevision,
  );
  const context = assembleSuggestionContext(
    target,
    candidateWindow,
    sourceContext,
    1_000,
  );
  expect(context.kind).toBe("assembled");
  if (context.kind !== "assembled") return;
  expect(context.packet.source.replies).toHaveLength(1);
  expect(
    context.packet.memories.map(
      (candidate: r<(typeof context.packet.memories)[number]>) =>
        candidate.ownerTenantId,
    ),
  ).toEqual([sourceOwner.tenantId, secondOwner.tenantId]);

  const syntheticProviderText =
    "Shared synthetic suggestion from a fake response.";
  const provider = await generateOpenAISuggestion(
    context.packet,
    "synthetic-test-key",
    async (url: r<string>, options: re<RequestInit>) => {
      expect(url).toBe("https://api.openai.com/v1/responses");
      expect(String(options.body)).toContain(
        "Synthetic cited memory from owner-a",
      );
      expect(String(options.body)).toContain(
        "Synthetic cited memory from owner-b",
      );
      return new Response(
        JSON.stringify({
          object: "response",
          status: "completed",
          model: OPENAI_SUGGESTION_MODEL,
          output: [
            { type: "reasoning" },
            {
              type: "message",
              role: "assistant",
              status: "completed",
              content: [
                {
                  type: "output_text",
                  text: JSON.stringify({ text: syntheticProviderText }),
                },
              ],
            },
          ],
          usage: { input_tokens: 120, output_tokens: 20, total_tokens: 140 },
        }),
      );
    },
  );
  expect(provider.kind).toBe("ready");
  if (provider.kind !== "ready") return;

  expect(
    await publishSuggestion(
      fixture.controlDb,
      fixture.resolveTenant,
      reservation.reservation,
      {
        text: provider.text,
        dependencies: context.packet.memories.map(
          (candidate: r<(typeof context.packet.memories)[number]>) => ({
            ownerTenantId: candidate.ownerTenantId,
            memoryId: candidate.memory.id,
          }),
        ),
      },
    ),
  ).toEqual({ kind: "published" });

  const published = await fixture.controlDb
    .selectFrom("group_suggestions")
    .select("id")
    .where("group_id", "=", target.groupId)
    .where("target_key", "=", target.targetKey)
    .executeTakeFirst();
  if (published === undefined) throw new Error("Published suggestion missing");

  for (const member of owners) {
    expect(
      await readSuggestion(
        fixture.controlDb,
        fixture.resolveTenant,
        member.tenantId,
        target,
      ),
    ).toEqual({
      kind: "ready",
      text: syntheticProviderText,
      suggestionId: published.id,
    });
  }

  const edit = {
    kind: "upsert",
    operationId: "synthetic-source-edit-owner-a",
    tenantId: sourceOwner.tenantId,
    connectionId: "connection-owner-a",
    workerFence: 0,
    source: { ...source, revisionId: "source-revision-owner-a-edited" },
    expectedParentGeneration: 1,
    observedAt: "2026-09-29T00:02:00.000Z",
    originalMessageAt: "2026-09-29T00:00:00.000Z",
    sourceRefId: "source-ref-owner-a-edited",
    expectedPartSourceRefId: sourceOwner.sourceRefId,
  } as const;
  expect(
    await prepareSourceCacheBarrier(fixture.controlDb, sourceOwner.db, edit),
  ).toEqual({ kind: "prepared" });
  for (const member of owners) {
    expect(
      await readSuggestion(
        fixture.controlDb,
        fixture.resolveTenant,
        member.tenantId,
        target,
      ),
    ).toEqual({ kind: "unavailable" });
  }
  expect(
    await reserveSuggestion(fixture.controlDb, sourceOwner.tenantId, target),
  ).toEqual({ kind: "unavailable" });
  expect(
    await publishSuggestion(
      fixture.controlDb,
      fixture.resolveTenant,
      reservation.reservation,
      { text: provider.text, dependencies: [] },
    ),
  ).toEqual({ kind: "unavailable" });
  expect(
    await applyFencedSourceChange(
      fixture.controlDb,
      sourceOwner.db,
      sourceOwner.writer,
      edit,
    ),
  ).toEqual({ kind: "settled" });
  for (const member of owners) {
    expect(
      await readSuggestion(
        fixture.controlDb,
        fixture.resolveTenant,
        member.tenantId,
        target,
      ),
    ).toEqual({ kind: "missing" });
  }

  await revokeAssignment(
    fixture.controlDb,
    `assignment-${secondOwner.tenantId}`,
  );
  for (const member of owners) {
    expect(
      await readSuggestion(
        fixture.controlDb,
        fixture.resolveTenant,
        member.tenantId,
        target,
      ),
    ).toEqual({ kind: "missing" });
  }
});
