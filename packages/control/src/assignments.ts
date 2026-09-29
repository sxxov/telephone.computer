import type {
  ChangeChatSelection,
  RegisterChatBindings,
} from "@telephone/contracts/control";
import { canonicalChatKey } from "@telephone/contracts/source";
import { sql, type Kysely, type Transaction } from "kysely";

import {
  advanceGroupAccess,
  type ControlSchema,
} from "../../storage/src/control.js";

export type SelectionResult =
  | { kind: "changed" | "existing"; revision: number }
  | {
      kind:
        | "not_authorized"
        | "operation_conflict"
        | "revision_conflict"
        | "unknown_chat"
        | "invalid_selection";
    };

async function setAssignment(
  trx: wr<Transaction<ControlSchema>>,
  groupId: string,
  actor: string,
  chatKey: string,
  active: 0 | 1,
): Promise<boolean> {
  const existing = await trx
    .selectFrom("chat_assignments")
    .select(["id", "active"])
    .where("group_id", "=", groupId)
    .where("owner_tenant_id", "=", actor)
    .where("chat_key", "=", chatKey)
    .executeTakeFirst();
  if (existing === undefined) {
    if (active === 1) {
      await trx
        .insertInto("chat_assignments")
        .values({
          id: crypto.randomUUID(),
          group_id: groupId,
          owner_tenant_id: actor,
          chat_key: chatKey,
          active: 1,
          epoch: 1,
        })
        .execute();
    }
    return active === 1;
  }
  if (existing.active === active) return false;
  await trx
    .updateTable("chat_assignments")
    .set({ active, epoch: sql<number>`epoch + 1` })
    .where("id", "=", existing.id)
    .execute();
  return true;
}

export async function changeChatSelection(
  db: wr<Kysely<ControlSchema>>,
  actor: string,
  groupId: string,
  input: r<ChangeChatSelection>,
): Promise<SelectionResult> {
  const add = input.add?.map(canonicalChatKey) ?? [];
  const remove = input.remove?.map(canonicalChatKey) ?? [];
  if (
    new Set(add).size !== add.length ||
    new Set(remove).size !== remove.length ||
    add.some((key: r<string>) => remove.includes(key)) ||
    (input.mode === "all" && remove.length > 0)
  ) {
    return { kind: "invalid_selection" };
  }
  const payload = JSON.stringify([
    input.expectedRevision,
    input.mode ?? null,
    add,
    remove,
  ]);

  return db
    .transaction()
    .execute(async (trx: wr<Transaction<ControlSchema>>) => {
      const scope = await trx
        .selectFrom("chat_selection_rules as rule")
        .innerJoin(
          "memberships as membership",
          "membership.group_id",
          "rule.group_id",
        )
        .innerJoin(
          "paid_groups as paid_group",
          "paid_group.id",
          "rule.group_id",
        )
        .innerJoin(
          "group_entitlements as entitlement",
          "entitlement.group_id",
          "rule.group_id",
        )
        .select(["rule.mode", "rule.revision"])
        .where("rule.group_id", "=", groupId)
        .where("rule.owner_tenant_id", "=", actor)
        .whereRef("membership.tenant_id", "=", "rule.owner_tenant_id")
        .where("membership.active", "=", 1)
        .where("paid_group.status", "in", ["provisioning", "active"])
        .where("entitlement.active", "=", 1)
        .executeTakeFirst();
      if (scope === undefined) return { kind: "not_authorized" };

      const previous = await trx
        .selectFrom("selection_operations")
        .select(["payload", "resulting_revision"])
        .where("group_id", "=", groupId)
        .where("owner_tenant_id", "=", actor)
        .where("operation_id", "=", input.operationId)
        .executeTakeFirst();
      if (previous !== undefined) {
        return previous.payload === payload
          ? { kind: "existing", revision: previous.resulting_revision }
          : { kind: "operation_conflict" };
      }
      if (scope.revision !== input.expectedRevision) {
        return { kind: "revision_conflict" };
      }

      const nextMode =
        scope.mode === "all" && remove.length > 0
          ? "explicit"
          : (input.mode ?? scope.mode);
      if (nextMode === "all" && add.length > 0) {
        return { kind: "invalid_selection" };
      }
      for (const key of add) {
        const known = await trx
          .selectFrom("owner_chat_bindings")
          .select("chat_key")
          .where("owner_tenant_id", "=", actor)
          .where("chat_key", "=", key)
          .executeTakeFirst();
        if (known === undefined) return { kind: "unknown_chat" };
      }
      if (nextMode === "all") {
        const known = await trx
          .selectFrom("owner_chat_bindings")
          .select("chat_key")
          .where("owner_tenant_id", "=", actor)
          .execute();
        for (const chat of known) {
          await setAssignment(trx, groupId, actor, chat.chat_key, 1);
        }
      }
      for (const key of add) {
        await setAssignment(trx, groupId, actor, key, 1);
      }
      for (const key of remove) {
        await setAssignment(trx, groupId, actor, key, 0);
      }
      const revision = scope.revision + 1;
      await trx
        .updateTable("chat_selection_rules")
        .set({ mode: nextMode, revision })
        .where("group_id", "=", groupId)
        .where("owner_tenant_id", "=", actor)
        .execute();
      await trx
        .insertInto("selection_operations")
        .values({
          group_id: groupId,
          owner_tenant_id: actor,
          operation_id: input.operationId,
          payload,
          resulting_revision: revision,
        })
        .execute();
      await advanceGroupAccess(trx, groupId);
      return { kind: "changed", revision };
    });
}

export async function registerChatBindings(
  db: wr<Kysely<ControlSchema>>,
  actor: string,
  input: r<RegisterChatBindings>,
): Promise<"registered" | "entitlement_required"> {
  return db
    .transaction()
    .execute(async (trx: wr<Transaction<ControlSchema>>) => {
      const allRules = await trx
        .selectFrom("chat_selection_rules as rule")
        .innerJoin(
          "memberships as membership",
          "membership.group_id",
          "rule.group_id",
        )
        .innerJoin(
          "paid_groups as paid_group",
          "paid_group.id",
          "rule.group_id",
        )
        .innerJoin(
          "group_entitlements as entitlement",
          "entitlement.group_id",
          "rule.group_id",
        )
        .select(["rule.group_id", "rule.mode"])
        .where("rule.owner_tenant_id", "=", actor)
        .whereRef("membership.tenant_id", "=", "rule.owner_tenant_id")
        .where("membership.active", "=", 1)
        .where("paid_group.status", "in", ["provisioning", "active"])
        .where("entitlement.active", "=", 1)
        .execute();
      if (allRules.length === 0) return "entitlement_required";

      const changedGroups = new Set<string>();
      for (const chat of input.chats) {
        const key = canonicalChatKey(chat);
        await sql`INSERT OR IGNORE INTO owner_chat_bindings
        (owner_tenant_id, chat_key, network, account_id, realm_id, conversation_id)
        VALUES (${actor}, ${key}, ${chat.network}, ${chat.accountId},
          ${chat.realmId ?? null}, ${chat.conversationId})`.execute(trx);
        for (const rule of allRules) {
          if (rule.mode !== "all") continue;
          if (await setAssignment(trx, rule.group_id, actor, key, 1)) {
            changedGroups.add(rule.group_id);
          }
        }
      }
      for (const groupId of changedGroups) {
        await advanceGroupAccess(trx, groupId);
      }
      return "registered";
    });
}
