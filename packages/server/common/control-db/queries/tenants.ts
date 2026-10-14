import { sql } from "kysely";
import type { ControlDb } from "../client";
import { changeStatements } from "./changes";

export function createTenantQueries(control: ControlDb) {
  return {
    read: (tenantId: string) =>
      control.db
        .selectFrom("tenants")
        .selectAll()
        .where("user_id", "=", tenantId)
        .executeTakeFirst(),
    priorProgress: async (tenantId: string, jobId: string) => {
      const prior = await control.db
        .selectFrom("jobs")
        .select("progress")
        .where("kind", "=", "provision_tenant")
        .where("tenant_id", "=", tenantId)
        .where("id", "!=", jobId)
        .where("state", "in", ["failed_final", "cancelled", "succeeded"])
        .where(sql<boolean>`json_extract(progress, '$.createDispatched') = 1`)
        .orderBy("created_at", "desc")
        .orderBy("id", "desc")
        .executeTakeFirst();
      return prior?.progress;
    },
    routing: async (tenantId: string) => {
      const tenant = await control.db
        .selectFrom("tenants")
        .select(["db_name", "db_host"])
        .where("user_id", "=", tenantId)
        .executeTakeFirst();
      return tenant === undefined || tenant.db_host === null
        ? null
        : { name: tenant.db_name, hostname: tenant.db_host };
    },
    routingEffects: (
      tenantId: string,
      database: r<{ name: string; hostname: string }>,
    ) => [
      control.db
        .updateTable("tenants")
        .set({ db_host: database.hostname })
        .where("user_id", "=", tenantId)
        .where("db_name", "=", database.name)
        .where("state", "=", "pending")
        .compile(),
    ],
    readyEffects: (
      tenantId: string,
      name: string,
      schemaVersion: number,
      now: number,
    ) => {
      const activated = sql<boolean>`owner_tenant_id = ${tenantId} AND status = 'provisioning'
        AND EXISTS (SELECT 1 FROM tenants WHERE user_id = ${tenantId}
          AND db_name = ${name} AND state = 'ready' AND schema_version >= ${schemaVersion})
        AND EXISTS (SELECT 1 FROM entitlements WHERE group_id = groups.id AND active = 1)
        AND EXISTS (SELECT 1 FROM group_members WHERE group_id = groups.id
          AND tenant_id = ${tenantId} AND role = 'owner')`;
      return [
        control.db
          .updateTable("tenants")
          .set({ state: "ready", schema_version: schemaVersion })
          .where("user_id", "=", tenantId)
          .where("db_name", "=", name)
          .where("state", "in", ["pending", "ready"])
          .compile(),
        // Before the update, the members of every group it activates learn its status changed (C120).
        ...changeStatements({
          kind: "group_entitlement",
          recipients: sql`SELECT member.tenant_id AS user_id, member.group_id AS subject_id
            FROM groups JOIN group_members AS member ON member.group_id = groups.id
            WHERE ${activated}`,
          when: sql<boolean>`1`,
          now,
        }).map((statement) => statement.compile(control.db)),
        sql`UPDATE groups SET status = 'active' WHERE ${activated}`.compile(
          control.db,
        ),
      ];
    },
  };
}
