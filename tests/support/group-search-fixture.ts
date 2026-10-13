import type { ControlDb } from "@server/common/control-db/client";
import { EMBEDDING_DIMS } from "@server/common/llm/tasks";
import {
  ownerMemories,
  openFileTenants,
  seedOwnerMemories,
  type OwnerMemory,
} from "./owner-memories";
import { migrateFileTenants } from "./tenant-db-fixture";

/** One owner of a searched group: its chats, assigned or not, and how it assigns them. */
export type SearchOwner = {
  tenantId: string;
  /** Chats assigned to the group: one row each, or every registered chat by Select All. */
  assigned: readonly string[];
  /** Chats the owner registered but did not assign (none with Select All). */
  unassigned: readonly string[];
  /** Chats with memories in the owner's tenant that the owner never registered. */
  unregistered?: readonly string[];
  selectAll?: boolean;
};

/** A seeded memory and the owner whose tenant holds it. */
export type SearchMemory = OwnerMemory & { ownerTenantId: string };

const never = new AbortController().signal;

/** A chat key: 64 hex digits naming the owner's `index`-th chat. */
export function searchChatKey(owner: number, index: number): string {
  return `${owner.toString(16).padStart(8, "0")}${index.toString(16).padStart(56, "0")}`;
}

/** An active, entitled group created by `actor`, who is its owner member with a ready tenant. */
export async function seedActiveGroup(
  control: ControlDb,
  groupId: string,
  actor: string,
  now: number,
) {
  await control.withWriteRetry(
    () =>
      control.batch([
        control.db.insertInto("groups").values({
          id: groupId,
          status: "active",
          name: "Synthetic search group",
          owner_tenant_id: actor,
          created_at: now,
        }),
        control.db.insertInto("pilot_grants").values({
          id: `grant-${groupId}`,
          tenant_id: actor,
          issued_at: now,
          consumed_group_id: groupId,
        }),
        control.db.insertInto("entitlements").values({
          group_id: groupId,
          grant_id: `grant-${groupId}`,
          active: 1,
          activated_at: now,
        }),
        control.db
          .insertInto("tenants")
          .values({
            user_id: actor,
            db_name: `local-${actor}`,
            db_host: null,
            schema_version: 1,
            state: "ready",
          })
          .onConflict((conflict) => conflict.doNothing()),
        control.db.insertInto("group_members").values({
          group_id: groupId,
          tenant_id: actor,
          role: "owner",
          joined_at: now,
        }),
      ]),
    never,
  );
}

/**
 * Makes each owner a member of `groupId` with a ready tenant (existing rows
 * are kept), registers its chats and assigns the `assigned` ones.
 */
export async function seedGroupOwners(
  control: ControlDb,
  groupId: string,
  owners: readonly r<SearchOwner>[],
  now: number,
) {
  const chats = owners.flatMap((owner: r<SearchOwner>) =>
    [...owner.assigned, ...owner.unassigned].map((chatKey: string) => ({
      id: `${owner.tenantId}-${chatKey}`,
      owner_tenant_id: owner.tenantId,
      chat_key: chatKey,
      network: "whatsapp" as const,
      account_id: `${owner.tenantId}-account`,
      realm_id: null,
      conversation_id: chatKey,
    })),
  );
  type Assignment = {
    owner: r<SearchOwner>;
    mode: "chat" | "select_all";
    chatKey: string | null;
  };
  const assignments = owners.flatMap((owner: r<SearchOwner>): Assignment[] =>
    owner.selectAll === true
      ? [{ owner, mode: "select_all", chatKey: null }]
      : owner.assigned.map((chatKey: string) => ({
          owner,
          mode: "chat",
          chatKey,
        })),
  );
  await control.withWriteRetry(
    () =>
      control.batch([
        control.db
          .insertInto("tenants")
          .values(
            owners.map((owner: r<SearchOwner>) => ({
              user_id: owner.tenantId,
              db_name: `local-${owner.tenantId}`,
              db_host: null,
              schema_version: 1,
              state: "ready" as const,
            })),
          )
          .onConflict((conflict) => conflict.doNothing()),
        control.db
          .insertInto("group_members")
          .values(
            owners.map((owner: r<SearchOwner>) => ({
              group_id: groupId,
              tenant_id: owner.tenantId,
              role: "member" as const,
              joined_at: now,
            })),
          )
          .onConflict((conflict) => conflict.doNothing()),
        control.db
          .insertInto("chats")
          .values(chats)
          .onConflict((conflict) => conflict.doNothing()),
        control.db.insertInto("group_assignments").values(
          assignments.map((assignment: r<Assignment>, index: number) => ({
            id: `${groupId}-assignment-${index}`,
            group_id: groupId,
            owner_tenant_id: assignment.owner.tenantId,
            mode: assignment.mode,
            chat_key: assignment.chatKey,
            created_at: now,
          })),
        ),
      ]),
    never,
  );
}

/**
 * Creates and migrates each owner's file tenant under `root` and writes
 * `perChat` memories into each of its chats, eligible or not. Memory ids name
 * their owner, so they are unique across the group.
 */
export async function seedSearchTenants(
  root: string,
  owners: readonly r<SearchOwner>[],
  perChat: number,
  vectorOf: (owner: number, index: number) => Float32Array,
): Promise<SearchMemory[]> {
  await migrateFileTenants(
    root,
    owners.map((owner: r<SearchOwner>) => owner.tenantId),
  );
  const tenants = await openFileTenants(root, EMBEDDING_DIMS);
  const all: SearchMemory[] = [];
  try {
    for (const [index, owner] of owners.entries()) {
      const chats = [
        ...owner.assigned,
        ...owner.unassigned,
        ...(owner.unregistered ?? []),
      ];
      const memories = ownerMemories(
        perChat * chats.length,
        chats,
        (memory: number) => vectorOf(index, memory),
        `${owner.tenantId}-memory`,
      );
      await tenants.write(owner.tenantId, (_db, client) =>
        seedOwnerMemories(client, memories, EMBEDDING_DIMS),
      );
      for (const memory of memories)
        all.push({ ...memory, ownerTenantId: owner.tenantId });
    }
  } finally {
    await tenants.close();
  }
  return all;
}
