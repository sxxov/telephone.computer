import type {
  AssignmentChangeResult,
  ReadSelectionResult,
  SelectionPage,
  SetSelectionMode,
} from "@common/contracts/http/groups";
import type { Clock } from "@server/common/platform/clock";
import { AppError } from "@server/common/platform/errors";
import { uuidv7 } from "@server/common/platform/ids";
import { sql } from "kysely";
import type { ControlDb } from "../client";
import { CHANGED, changeStatements, groupRecipients } from "./changes";

function assignmentScope(
  control: ControlDb,
  actor: string,
  groupId: string,
  chatKey: string | null,
) {
  return control.db
    .selectFrom("groups")
    .innerJoin("group_members", "group_members.group_id", "groups.id")
    .innerJoin("entitlements", "entitlements.group_id", "groups.id")
    .select("groups.access_epoch")
    .select((eb) => [
      eb
        .exists(
          eb
            .selectFrom("group_assignments")
            .select("id")
            .where("group_id", "=", groupId)
            .where("owner_tenant_id", "=", actor)
            .where("mode", "=", "select_all"),
        )
        .as("all"),
      eb
        .exists(
          eb
            .selectFrom("group_assignments")
            .select("id")
            .where("group_id", "=", groupId)
            .where("owner_tenant_id", "=", actor)
            .where("mode", "=", "chat")
            .where("chat_key", "=", chatKey),
        )
        .as("selected"),
      eb
        .exists(
          eb
            .selectFrom("chats")
            .select("id")
            .where("owner_tenant_id", "=", actor)
            .where("chat_key", "=", chatKey),
        )
        .as("known"),
    ])
    .where("groups.id", "=", groupId)
    .where("groups.status", "in", ["provisioning", "active"])
    .where("group_members.tenant_id", "=", actor)
    .where("entitlements.active", "=", 1);
}

function currentEpoch(groupId: string, epoch: number) {
  return sql<boolean>`EXISTS (SELECT 1 FROM groups
    WHERE id = ${groupId} AND access_epoch = ${epoch})`;
}

function advanceEpoch(groupId: string, epoch: number) {
  return sql`UPDATE groups SET access_epoch = access_epoch + 1
    WHERE id = ${groupId} AND access_epoch = ${epoch} AND changes() > 0
    RETURNING access_epoch`;
}

/** The group's members learn its chats changed, when the epoch advance just before this ran (C120). */
function chatsChanged(groupId: string, now: number) {
  return changeStatements({
    kind: "group_chats",
    recipients: groupRecipients(groupId),
    when: CHANGED,
    now,
  });
}

/**
 * A fresh UUIDv7 per row, generated in SQL to preserve many chats without an unbounded JS list.
 * The platform supplies the timestamp and version; SQL fills the 74 random bits.
 */
export function assignmentIdSql() {
  const prefix = uuidv7().slice(0, 15);
  return sql<string>`lower(${prefix} || substr(hex(randomblob(2)), 1, 3)
    || '-' || substr('89ab', (random() & 3) + 1, 1)
    || substr(hex(randomblob(2)), 1, 3) || '-' || hex(randomblob(6)))`;
}

function explicitChats(
  actor: string,
  groupId: string,
  epoch: number,
  now: number,
  excluded: string | null,
) {
  const id = assignmentIdSql();
  return sql`INSERT INTO group_assignments
    (id, group_id, owner_tenant_id, mode, chat_key, created_at)
    SELECT ${id}, ${groupId}, ${actor}, 'chat', chat_key, ${now}
    FROM chats WHERE owner_tenant_id = ${actor}
      AND (${excluded} IS NULL OR chat_key <> ${excluded})
      AND ${currentEpoch(groupId, epoch)}
    ON CONFLICT (group_id, owner_tenant_id, chat_key) WHERE mode = 'chat'
    DO NOTHING`;
}

class AssignmentQueries {
  readonly #control: ControlDb;
  readonly #clock: r<Clock>;

  constructor(control: ControlDb, clock: r<Clock>) {
    this.#control = control;
    this.#clock = clock;
  }

  async readSelection(
    actor: string,
    groupId: string,
    page: r<SelectionPage>,
    signal: AbortSignal,
  ): Promise<ReadSelectionResult> {
    signal.throwIfAborted();
    const rows = await this.#control.db
      .with("scope", () => assignmentScope(this.#control, actor, groupId, null))
      .selectFrom("scope")
      .leftJoin("chats", (join) =>
        join
          .on("chats.owner_tenant_id", "=", actor)
          .on("chats.chat_key", ">", page.after ?? "")
          .on((eb) =>
            page.expectedAccessEpoch === undefined
              ? sql<boolean>`1`
              : eb("scope.access_epoch", "=", page.expectedAccessEpoch),
          )
          .on((eb) =>
            eb.or([
              eb("scope.all", "=", 1),
              eb.exists(
                eb
                  .selectFrom("group_assignments")
                  .select("id")
                  .where("group_id", "=", groupId)
                  .where("owner_tenant_id", "=", actor)
                  .where("mode", "=", "chat")
                  .whereRef("chat_key", "=", "chats.chat_key"),
              ),
            ]),
          ),
      )
      .select(["scope.access_epoch", "scope.all", "chats.chat_key"])
      .orderBy("chats.chat_key")
      .limit(page.limit + 1)
      .execute();
    const scope = rows[0];
    if (scope === undefined) return { kind: "not_authorized" };
    if (
      page.expectedAccessEpoch !== undefined &&
      page.expectedAccessEpoch !== scope.access_epoch
    )
      return { kind: "conflict" };
    const items = rows.flatMap((row) =>
      row.chat_key === null ? [] : [{ chatKey: row.chat_key }],
    );
    const more = items.length > page.limit;
    if (more) items.pop();
    return {
      kind: "selection",
      mode: scope.all ? "all" : "explicit",
      accessEpoch: scope.access_epoch,
      items,
      next: more ? (items.at(-1)?.chatKey ?? null) : null,
    };
  }

  assignChat(
    actor: string,
    groupId: string,
    chatKey: string,
    signal: AbortSignal,
  ): Promise<AssignmentChangeResult> {
    return this.#control.withWriteRetry(async () => {
      const scope = await assignmentScope(
        this.#control,
        actor,
        groupId,
        chatKey,
      ).executeTakeFirst();
      if (scope === undefined) return { kind: "not_authorized" };
      if (!scope.known) return { kind: "unknown_chat" };
      if (scope.all || scope.selected)
        return { kind: "existing", accessEpoch: scope.access_epoch };
      const now = this.#clock.now();
      const results = await this.#control.batch([
        sql`INSERT INTO group_assignments
          (id, group_id, owner_tenant_id, mode, chat_key, created_at)
          SELECT ${uuidv7()}, ${groupId}, ${actor}, 'chat', ${chatKey}, ${now}
          WHERE ${currentEpoch(groupId, scope.access_epoch)}
          ON CONFLICT (group_id, owner_tenant_id, chat_key) WHERE mode = 'chat'
          DO NOTHING`,
        advanceEpoch(groupId, scope.access_epoch),
        ...chatsChanged(groupId, now),
      ]);
      if (results[1]?.rows.length === 0) throw new AppError("conflict", {});
      return { kind: "changed", accessEpoch: scope.access_epoch + 1 };
    }, signal);
  }

  unassignChat(
    actor: string,
    groupId: string,
    chatKey: string,
    signal: AbortSignal,
  ): Promise<AssignmentChangeResult> {
    return this.#control.withWriteRetry(async () => {
      const scope = await assignmentScope(
        this.#control,
        actor,
        groupId,
        chatKey,
      ).executeTakeFirst();
      if (scope === undefined) return { kind: "not_authorized" };
      if (!scope.known) return { kind: "unknown_chat" };
      if (!scope.all && !scope.selected)
        return { kind: "existing", accessEpoch: scope.access_epoch };
      const now = this.#clock.now();
      const statements = [
        sql`DELETE FROM suggestion_cache WHERE group_id = ${groupId}
          AND id IN (SELECT suggestion_id FROM suggestion_dependencies
            WHERE owner_tenant_id = ${actor} AND chat_key = ${chatKey})
          AND ${currentEpoch(groupId, scope.access_epoch)}`,
        ...(scope.all
          ? [explicitChats(actor, groupId, scope.access_epoch, now, chatKey)]
          : []),
        sql`DELETE FROM group_assignments WHERE group_id = ${groupId}
          AND owner_tenant_id = ${actor}
          AND (mode = 'select_all' OR chat_key = ${chatKey})
          AND ${currentEpoch(groupId, scope.access_epoch)}`,
        advanceEpoch(groupId, scope.access_epoch),
      ];
      const results = await this.#control.batch([
        ...statements,
        ...chatsChanged(groupId, now),
      ]);
      if (results[statements.length - 1]?.rows.length === 0)
        throw new AppError("conflict", {});
      return { kind: "changed", accessEpoch: scope.access_epoch + 1 };
    }, signal);
  }

  setSelectionMode(
    actor: string,
    groupId: string,
    input: r<SetSelectionMode>,
    signal: AbortSignal,
  ): Promise<AssignmentChangeResult> {
    return this.#control.withWriteRetry(async () => {
      const scope = await assignmentScope(
        this.#control,
        actor,
        groupId,
        null,
      ).executeTakeFirst();
      if (scope === undefined) return { kind: "not_authorized" };
      if (input.expectedAccessEpoch !== scope.access_epoch)
        return { kind: "conflict" };
      if (Boolean(scope.all) === (input.mode === "all"))
        return { kind: "existing", accessEpoch: scope.access_epoch };
      const now = this.#clock.now();
      const queries =
        input.mode === "all"
          ? [
              sql`INSERT INTO group_assignments
            (id, group_id, owner_tenant_id, mode, chat_key, created_at)
            SELECT ${uuidv7()}, ${groupId}, ${actor}, 'select_all', NULL, ${now}
            WHERE ${currentEpoch(groupId, scope.access_epoch)}`,
            ]
          : [
              explicitChats(actor, groupId, scope.access_epoch, now, null),
              sql`DELETE FROM group_assignments WHERE group_id = ${groupId}
            AND owner_tenant_id = ${actor} AND mode = 'select_all'
            AND ${currentEpoch(groupId, scope.access_epoch)}`,
            ];
      const results = await this.#control.batch([
        ...queries,
        advanceEpoch(groupId, scope.access_epoch),
        ...chatsChanged(groupId, now),
      ]);
      if (results[queries.length]?.rows.length === 0)
        return { kind: "conflict" };
      return { kind: "changed", accessEpoch: scope.access_epoch + 1 };
    }, signal);
  }
}

export function createAssignmentQueries(control: ControlDb, clock: r<Clock>) {
  return new AssignmentQueries(control, clock);
}
