import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";

import { Kysely } from "kysely";

import { LocalEventPage } from "../../packages/contracts/src/connector.js";
import {
  sourceParentKey,
  sourcePartKey,
  type SourceMessageRef,
} from "../../packages/contracts/src/source.js";
import type { SourceNetwork } from "../../packages/contracts/src/source.js";
import { readGroupMemoryPage } from "../../packages/memory/src/retrieve.js";
import { validateMemoryCandidate } from "../../packages/memory/src/validate.js";
import {
  openControlDatabase,
  readGroupSuggestion,
  revokeAssignment,
  type ControlSchema,
} from "../../packages/storage/src/control.js";
import {
  migrateControl,
  migrateTenant,
} from "../../packages/storage/src/migrate.js";
import {
  claimTenantIdentity,
  openTenantDatabase,
  TenantWriter,
  type TenantSchema,
} from "../../packages/storage/src/tenant.js";

const controlDatabases: Kysely<ControlSchema>[] = [];
const tenantWriters: TenantWriter[] = [];
const temporaryDirectories: string[] = [];

afterEach(async () => {
  for (const writer of tenantWriters) await writer.close();
  for (const db of controlDatabases) await db.destroy();
  for (const directory of temporaryDirectories) {
    rmSync(directory, { recursive: true, force: true });
  }
  tenantWriters.length = 0;
  controlDatabases.length = 0;
  temporaryDirectories.length = 0;
});

function temporaryDirectory(): string {
  const directory = mkdtempSync(
    join("/private/tmp", "telephone-synthetic-path-"),
  );
  temporaryDirectories.push(directory);
  return directory;
}

describe("synthetic connector-to-group path", () => {
  test("validates source pages, persists cited memories, and scopes suggestions to groups", async () => {
    const directory = temporaryDirectory();
    const tenantDb = await openTenantDatabase(
      `file:${join(directory, "owner.db")}`,
    );
    await migrateTenant(tenantDb);
    await claimTenantIdentity(tenantDb, "owner-a", "synthetic-owner-a");
    const writer = new TenantWriter(tenantDb);
    tenantWriters.push(writer);

    const controlDb = await openControlDatabase(
      `file:${join(directory, "control.db")}`,
    );
    controlDatabases.push(controlDb);
    await migrateControl(controlDb);

    const fixtures = [
      { network: "whatsapp", conversationId: "wa-chat", messageId: "wa-1" },
      {
        network: "instagram",
        conversationId: "ig-chat",
        messageId: "ig-1",
      },
      {
        network: "facebook_messenger",
        conversationId: "fb-chat",
        messageId: "fb-1",
      },
    ] as const;

    for (const fixture of fixtures) {
      const page = {
        version: 1,
        connectionId: "connection-owner-a",
        generation: "generation-1",
        events: [
          {
            version: 1,
            kind: "message",
            sequence: "1",
            eventId: `$synthetic-${fixture.messageId}:telephone.local`,
            connectionId: "connection-owner-a",
            generation: "generation-1",
            source: {
              chat: {
                network: fixture.network,
                accountId: "account-owner-a",
                conversationId: fixture.conversationId,
              },
              messageId: fixture.messageId,
              revisionId: `${fixture.messageId}-revision-1`,
            },
            senderId: "synthetic-sender",
            sourceTimestamp: "2026-09-29T00:00:00.000Z",
            text: `Synthetic ${fixture.network} message`,
          },
        ],
        next: "1",
      };
      expect(LocalEventPage.allows(page)).toBe(true);

      const sourceRefId = `source-${fixture.network}`;
      const source: SourceMessageRef = page.events[0]!.source;
      const messageKey = sourcePartKey(source);
      const parentKey = sourceParentKey(source);
      await tenantDb
        .insertInto("source_refs")
        .values({
          id: sourceRefId,
          message_key: messageKey,
          connection_id: "connection-owner-a",
          network: fixture.network,
          account_id: "account-owner-a",
          realm_id: null,
          conversation_id: fixture.conversationId,
          message_id: fixture.messageId,
          revision_id: `${fixture.messageId}-revision-1`,
          observed_at: "2026-09-29T00:00:00.000Z",
          parent_key: parentKey,
          part_present: 0,
          part_id: null,
          status: "present",
        })
        .execute();
      await tenantDb
        .insertInto("source_heads")
        .values({ message_key: messageKey, current_source_ref_id: sourceRefId })
        .execute();
      await tenantDb
        .insertInto("source_parent_heads")
        .values({
          parent_key: parentKey,
          status: "active",
          generation: 1,
          revision_id: source.revisionId ?? null,
          changed_at: "2026-09-29T00:00:00.000Z",
        })
        .execute();

      const candidate = {
        jobKey: `job-${fixture.network}`,
        receiptId: `receipt-${fixture.network}`,
        fundingGroupId: "group-a",
        workerFence: 0,
        memory: {
          id: `memory-${fixture.network}`,
          connectionId: "connection-owner-a",
          network: fixture.network,
          accountId: "account-owner-a",
          realmId: null,
          conversationId: fixture.conversationId,
          content: `Synthetic memory from ${fixture.network}`,
          recordedAt: "2026-09-29T00:01:00.000Z",
          effectiveAt: "2026-09-29T00:00:00.000Z",
          extractionVersion: "synthetic-v1",
        },
        sourceRefIds: [sourceRefId],
      };
      const validation = validateMemoryCandidate(candidate, {
        connectionId: "connection-owner-a",
        chat: source.chat,
        sourceStartAt: "2026-09-29T00:00:00.000Z",
        sourceEndAt: "2026-09-30T00:00:00.000Z",
        admittedEvidence: [
          {
            sourceRefId,
            connectionId: "connection-owner-a",
            chat: source.chat,
            occurredAt: page.events[0]!.sourceTimestamp,
            primary: true,
          },
        ],
        supersedableMemories: [],
      });
      expect(validation.kind).toBe("valid");
      if (validation.kind !== "valid")
        throw new Error("Invalid fixture memory");
      const result = await writer.commitMemory(validation.input);
      expect(result).toEqual({
        kind: "committed",
        receiptId: `receipt-${fixture.network}`,
      });
    }

    const messages = await tenantDb
      .selectFrom("memory_events")
      .innerJoin(
        "memory_citations",
        "memory_citations.memory_id",
        "memory_events.id",
      )
      .innerJoin(
        "source_refs",
        "source_refs.id",
        "memory_citations.source_ref_id",
      )
      .innerJoin(
        "source_heads",
        "source_heads.current_source_ref_id",
        "source_refs.id",
      )
      .select([
        "memory_events.id",
        "memory_events.network",
        "source_refs.id as sourceRefId",
        "source_refs.conversation_id as conversationId",
      ])
      .orderBy("memory_events.network")
      .execute();
    expect(messages).toHaveLength(3);
    expect(
      messages.map((message: r<(typeof messages)[number]>) => message.network),
    ).toEqual([
      "facebook_messenger",
      "instagram",
      "whatsapp",
    ] satisfies SourceNetwork[]);

    await controlDb
      .insertInto("paid_groups")
      .values([
        {
          id: "group-a",
          status: "active",
          name: "Synthetic Group A",
          owner_tenant_id: "owner-a",
          created_at: "2026-09-29T00:00:00.000Z",
        },
        {
          id: "group-b",
          status: "active",
          name: "Synthetic Group B",
          owner_tenant_id: "owner-a",
          created_at: "2026-09-29T00:00:00.000Z",
        },
      ])
      .execute();
    await controlDb
      .insertInto("tenants")
      .values({
        tenant_id: "owner-a",
        database_name: "synthetic-owner-a",
        schema_version: 4,
        ready: 1,
        updated_at: "2026-09-29T00:00:00.000Z",
      })
      .execute();
    await controlDb
      .insertInto("pilot_creation_grants")
      .values([
        {
          id: "pilot-a",
          tenant_id: "owner-a",
          issued_at: "2026-09-29T00:00:00.000Z",
          consumed_group_id: "group-a",
        },
        {
          id: "pilot-b",
          tenant_id: "owner-a",
          issued_at: "2026-09-29T00:00:00.000Z",
          consumed_group_id: "group-b",
        },
      ])
      .execute();
    await controlDb
      .insertInto("group_entitlements")
      .values([
        {
          group_id: "group-a",
          grant_id: "pilot-a",
          active: 1,
          activated_at: "2026-09-29T00:00:00.000Z",
        },
        {
          group_id: "group-b",
          grant_id: "pilot-b",
          active: 1,
          activated_at: "2026-09-29T00:00:00.000Z",
        },
      ])
      .execute();
    await controlDb
      .insertInto("memberships")
      .values([
        { group_id: "group-a", tenant_id: "owner-a", active: 1, role: "owner" },
        {
          group_id: "group-a",
          tenant_id: "member-a",
          active: 1,
          role: "member",
        },
        { group_id: "group-b", tenant_id: "owner-a", active: 1, role: "owner" },
        {
          group_id: "group-b",
          tenant_id: "member-a",
          active: 1,
          role: "member",
        },
      ])
      .execute();
    await controlDb
      .insertInto("owner_chat_bindings")
      .values([
        {
          owner_tenant_id: "owner-a",
          chat_key: "whatsapp-chat",
          network: "whatsapp",
          account_id: "account-owner-a",
          realm_id: null,
          conversation_id: "wa-chat",
        },
        {
          owner_tenant_id: "owner-a",
          chat_key: "instagram-chat",
          network: "instagram",
          account_id: "account-owner-a",
          realm_id: null,
          conversation_id: "ig-chat",
        },
      ])
      .execute();
    await controlDb
      .insertInto("chat_assignments")
      .values([
        {
          id: "assignment-a",
          group_id: "group-a",
          owner_tenant_id: "owner-a",
          chat_key: "whatsapp-chat",
          active: 1,
          epoch: 4,
        },
        {
          id: "assignment-b",
          group_id: "group-b",
          owner_tenant_id: "owner-a",
          chat_key: "instagram-chat",
          active: 1,
          epoch: 7,
        },
      ])
      .execute();
    await controlDb
      .insertInto("group_suggestions")
      .values([
        {
          id: "suggestion-a",
          group_id: "group-a",
          assignment_id: "assignment-a",
          target_key: "whatsapp-target",
          text: "Synthetic group A suggestion",
          assignment_epoch: 4,
        },
        {
          id: "suggestion-b",
          group_id: "group-b",
          assignment_id: "assignment-b",
          target_key: "instagram-target",
          text: "Synthetic group B suggestion",
          assignment_epoch: 7,
        },
      ])
      .execute();
    await controlDb
      .insertInto("suggestion_dependencies")
      .values([
        {
          suggestion_id: "suggestion-a",
          owner_tenant_id: "owner-a",
          memory_id: "memory-whatsapp",
        },
        {
          suggestion_id: "suggestion-b",
          owner_tenant_id: "owner-a",
          memory_id: "memory-instagram",
        },
      ])
      .execute();

    expect(
      await readGroupSuggestion(
        controlDb,
        "group-a",
        "member-a",
        "whatsapp-target",
      ),
    ).toBe("Synthetic group A suggestion");
    expect(
      await readGroupSuggestion(
        controlDb,
        "group-b",
        "member-a",
        "instagram-target",
      ),
    ).toBe("Synthetic group B suggestion");
    expect(
      await readGroupSuggestion(
        controlDb,
        "group-a",
        "member-a",
        "instagram-target",
      ),
    ).toBeNull();
    expect(
      await readGroupSuggestion(
        controlDb,
        "group-b",
        "member-a",
        "whatsapp-target",
      ),
    ).toBeNull();

    const ownerDb = async (tenantId: string, databaseName: string) => {
      expect(tenantId).toBe("owner-a");
      expect(databaseName).toBe("synthetic-owner-a");
      return tenantDb;
    };
    const groupAMemory = await readGroupMemoryPage(
      controlDb,
      ownerDb,
      "member-a",
      "group-a",
      1,
    );
    expect(groupAMemory.kind).toBe("page");
    if (groupAMemory.kind !== "page") return;
    expect(
      groupAMemory.memories.map(
        (memory: r<(typeof groupAMemory.memories)[number]>) => memory.id,
      ),
    ).toEqual(["memory-whatsapp"]);
    expect(groupAMemory.assignedChats).toBe(1);
    expect(groupAMemory.availableChats).toBe(1);
    expect(groupAMemory.unavailableChats).toBe(0);
    expect(
      (await readGroupMemoryPage(controlDb, ownerDb, "member-a", "group-b", 1))
        .kind,
    ).toBe("page");
    expect(
      await readGroupMemoryPage(controlDb, ownerDb, "outsider", "group-a", 1),
    ).toEqual({ kind: "not_authorized" });

    await controlDb
      .insertInto("tenants")
      .values({
        tenant_id: "owner-b",
        database_name: "pending-owner-b",
        schema_version: null,
        ready: 0,
        updated_at: "2026-09-29T00:00:00.000Z",
      })
      .execute();
    await controlDb
      .insertInto("memberships")
      .values({
        group_id: "group-a",
        tenant_id: "owner-b",
        active: 1,
        role: "member",
      })
      .execute();
    await controlDb
      .insertInto("owner_chat_bindings")
      .values({
        owner_tenant_id: "owner-b",
        chat_key: "pending-chat",
        network: "whatsapp",
        account_id: "account-owner-b",
        realm_id: null,
        conversation_id: "pending-conversation",
      })
      .execute();
    await controlDb
      .insertInto("chat_assignments")
      .values({
        id: "assignment-z",
        group_id: "group-a",
        owner_tenant_id: "owner-b",
        chat_key: "pending-chat",
        active: 1,
        epoch: 1,
      })
      .execute();
    const pendingCoverage = await readGroupMemoryPage(
      controlDb,
      ownerDb,
      "member-a",
      "group-a",
      1,
      groupAMemory.next,
    );
    expect(pendingCoverage.kind).toBe("page");
    if (pendingCoverage.kind !== "page") return;
    expect(pendingCoverage.memories).toEqual([]);
    expect(pendingCoverage.assignedChats).toBe(2);
    expect(pendingCoverage.availableChats).toBe(1);
    expect(pendingCoverage.unavailableChats).toBe(1);
    expect(pendingCoverage.next).toBeNull();

    await revokeAssignment(controlDb, "assignment-a");
    expect(
      await readGroupMemoryPage(
        controlDb,
        ownerDb,
        "member-a",
        "group-a",
        1,
        groupAMemory.next,
      ),
    ).toEqual({ kind: "access_changed" });
    expect(
      await readGroupSuggestion(
        controlDb,
        "group-a",
        "member-a",
        "whatsapp-target",
      ),
    ).toBeNull();
    expect(
      await controlDb
        .selectFrom("suggestion_dependencies")
        .select("suggestion_id")
        .where("suggestion_id", "=", "suggestion-a")
        .execute(),
    ).toEqual([]);
    expect(
      await readGroupSuggestion(
        controlDb,
        "group-b",
        "member-a",
        "instagram-target",
      ),
    ).toBe("Synthetic group B suggestion");
    expect(
      (
        await readGroupMemoryPage(
          controlDb,
          async (tenantId: string, databaseName: string) => {
            await revokeAssignment(controlDb, "assignment-b");
            return ownerDb(tenantId, databaseName);
          },
          "member-a",
          "group-b",
          1,
        )
      ).kind,
    ).toBe("access_changed");
  });
});
