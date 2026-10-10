import {
  RegisterIngestSourceLink,
  type RegisterIngestSourceLinkResult,
} from "@telephone/contracts/control";
import {
  canonicalChatKey,
  OpaqueId,
  SafeNonnegativeRevision,
} from "@telephone/contracts/source";
import type { Kysely, OnConflictBuilder, Transaction } from "kysely";

import type { ControlSchema } from "../../storage/src/control.js";

export async function registerIngestSourceLink(
  db: wr<Kysely<ControlSchema>>,
  actorId: string,
  authenticatedSessionId: string,
  proposed: r<RegisterIngestSourceLink>,
): Promise<RegisterIngestSourceLinkResult | { kind: "unauthorized" }> {
  const actor = OpaqueId.assert(actorId);
  const sessionId = OpaqueId.assert(authenticatedSessionId);
  const parsed = RegisterIngestSourceLink.assert(proposed);
  const input = { ...parsed, chat: { ...parsed.chat } };
  if (input.chat.network !== "whatsapp" || input.chat.realmId !== undefined)
    return { kind: "not_authorized" };
  const chatKey = canonicalChatKey(input.chat);
  const conflict = Symbol("Source link conflict");

  try {
    return await db
      .transaction()
      .execute(
        async (
          trx: wr<Transaction<ControlSchema>>,
        ): Promise<
          RegisterIngestSourceLinkResult | { kind: "unauthorized" }
        > => {
          const session = await trx
            .selectFrom("session")
            .select(["userId", "expiresAt"])
            .where("id", "=", sessionId)
            .executeTakeFirst();
          const now = Date.now();
          const expiresAt =
            session === undefined ? NaN : Date.parse(session.expiresAt);
          if (
            session?.userId !== actor ||
            !Number.isFinite(expiresAt) ||
            new Date(expiresAt).toISOString() !== session.expiresAt ||
            expiresAt <= now
          )
            return { kind: "unauthorized" };

          const device = await trx
            .selectFrom("ingest_devices")
            .select("id")
            .where("id", "=", input.registrationId)
            .where("user_id", "=", actor)
            .where("revoked_at", "is", null)
            .executeTakeFirst();
          if (device === undefined) return { kind: "not_authorized" };

          const scope = await trx
            .selectFrom("chat_assignments as assignment")
            .innerJoin(
              "owner_chat_bindings as chat",
              "chat.chat_key",
              "assignment.chat_key",
            )
            .innerJoin(
              "paid_groups as paid_group",
              "paid_group.id",
              "assignment.group_id",
            )
            .innerJoin(
              "group_entitlements as entitlement",
              "entitlement.group_id",
              "paid_group.id",
            )
            .innerJoin(
              "memberships as membership",
              "membership.group_id",
              "paid_group.id",
            )
            .innerJoin(
              "chat_selection_rules as rule",
              "rule.group_id",
              "paid_group.id",
            )
            .innerJoin(
              "tenants as group_owner",
              "group_owner.tenant_id",
              "paid_group.owner_tenant_id",
            )
            .innerJoin(
              "tenants as chat_owner",
              "chat_owner.tenant_id",
              "assignment.owner_tenant_id",
            )
            .select([
              "assignment.id",
              "assignment.epoch",
              "paid_group.access_revision",
              "rule.revision",
              "rule.mode",
            ])
            .where("assignment.group_id", "=", input.groupId)
            .where("assignment.owner_tenant_id", "=", actor)
            .where("assignment.chat_key", "=", chatKey)
            .where("assignment.active", "=", 1)
            .whereRef("chat.owner_tenant_id", "=", "assignment.owner_tenant_id")
            .where("chat.network", "=", input.chat.network)
            .where("chat.account_id", "=", input.chat.accountId)
            .where("chat.realm_id", "is", null)
            .where("chat.conversation_id", "=", input.chat.conversationId)
            .where("paid_group.status", "=", "active")
            .where("entitlement.active", "=", 1)
            .where("membership.tenant_id", "=", actor)
            .where("membership.active", "=", 1)
            .where("rule.owner_tenant_id", "=", actor)
            .where("group_owner.ready", "=", 1)
            .where("chat_owner.ready", "=", 1)
            .executeTakeFirst();
          if (scope === undefined) return { kind: "not_authorized" };
          if (
            scope.access_revision !== input.expectedAccessRevision ||
            scope.revision !== input.expectedRuleRevision
          )
            return { kind: "access_changed" };
          SafeNonnegativeRevision.assert(scope.access_revision);
          SafeNonnegativeRevision.assert(scope.revision);
          SafeNonnegativeRevision.assert(scope.epoch);

          await trx
            .insertInto("owner_source_connections")
            .values({
              id: crypto.randomUUID(),
              user_id: actor,
              network: "whatsapp",
              account_id: input.chat.accountId,
            })
            .onConflict(
              (
                key: re<
                  OnConflictBuilder<ControlSchema, "owner_source_connections">
                >,
              ) =>
                key.columns(["user_id", "network", "account_id"]).doNothing(),
            )
            .execute();
          const connection = await trx
            .selectFrom("owner_source_connections")
            .select("id")
            .where("user_id", "=", actor)
            .where("network", "=", "whatsapp")
            .where("account_id", "=", input.chat.accountId)
            .executeTakeFirstOrThrow();
          await trx
            .insertInto("device_source_links")
            .values({
              id: crypto.randomUUID(),
              user_id: actor,
              registration_id: input.registrationId,
              owner_connection_id: connection.id,
              network: "whatsapp",
              account_id: input.chat.accountId,
              local_connection_id: input.localConnectionId,
              link_epoch: input.linkEpoch,
            })
            .onConflict(
              (
                key: re<
                  OnConflictBuilder<ControlSchema, "device_source_links">
                >,
              ) =>
                key
                  .columns([
                    "user_id",
                    "registration_id",
                    "network",
                    "account_id",
                  ])
                  .doNothing(),
            )
            .execute();
          const link = await trx
            .selectFrom("device_source_links")
            .select([
              "id",
              "owner_connection_id",
              "local_connection_id",
              "link_epoch",
            ])
            .where("user_id", "=", actor)
            .where("registration_id", "=", input.registrationId)
            .where("network", "=", "whatsapp")
            .where("account_id", "=", input.chat.accountId)
            .executeTakeFirstOrThrow();
          if (
            link.owner_connection_id !== connection.id ||
            link.local_connection_id !== input.localConnectionId ||
            link.link_epoch !== input.linkEpoch
          )
            throw conflict;
          return {
            kind: "registered",
            ownerId: actor,
            groupId: input.groupId,
            chat: input.chat,
            registrationId: input.registrationId,
            sourceLinkId: link.id,
            ownerConnectionId: connection.id,
            localConnectionId: input.localConnectionId,
            linkEpoch: input.linkEpoch,
            accessRevision: scope.access_revision,
            ruleRevision: scope.revision,
            selectionMode: scope.mode,
            assignmentId: scope.id,
            assignmentEpoch: scope.epoch,
          };
        },
      );
  } catch (error: unknown) {
    if (error === conflict) return { kind: "source_link_conflict" };
    throw error;
  }
}
