import type { ColumnDefinitionBuilder, Kysely, Migration } from "kysely";

export const controlFoundationMigration: Migration = {
  async up(db: wr<Kysely<Record<string, unknown>>>) {
    await db.schema
      .createTable("paid_groups")
      .addColumn("id", "text", (column: wr<ColumnDefinitionBuilder>) =>
        column.primaryKey(),
      )
      .addColumn("status", "text", (column: wr<ColumnDefinitionBuilder>) =>
        column.notNull(),
      )
      .execute();

    await db.schema
      .createTable("memberships")
      .addColumn("group_id", "text", (column: wr<ColumnDefinitionBuilder>) =>
        column.references("paid_groups.id").onDelete("cascade").notNull(),
      )
      .addColumn("tenant_id", "text", (column: wr<ColumnDefinitionBuilder>) =>
        column.notNull(),
      )
      .addColumn("active", "integer", (column: wr<ColumnDefinitionBuilder>) =>
        column.notNull(),
      )
      .addPrimaryKeyConstraint("memberships_pk", ["group_id", "tenant_id"])
      .execute();

    await db.schema
      .createTable("chat_assignments")
      .addColumn("id", "text", (column: wr<ColumnDefinitionBuilder>) =>
        column.primaryKey(),
      )
      .addColumn("group_id", "text", (column: wr<ColumnDefinitionBuilder>) =>
        column.references("paid_groups.id").onDelete("cascade").notNull(),
      )
      .addColumn(
        "owner_tenant_id",
        "text",
        (column: wr<ColumnDefinitionBuilder>) => column.notNull(),
      )
      .addColumn("chat_key", "text", (column: wr<ColumnDefinitionBuilder>) =>
        column.notNull(),
      )
      .addColumn("active", "integer", (column: wr<ColumnDefinitionBuilder>) =>
        column.notNull(),
      )
      .addColumn("epoch", "integer", (column: wr<ColumnDefinitionBuilder>) =>
        column.notNull(),
      )
      .addUniqueConstraint("chat_assignments_group_chat_unique", [
        "group_id",
        "owner_tenant_id",
        "chat_key",
      ])
      .addUniqueConstraint("chat_assignments_id_group_unique", [
        "id",
        "group_id",
      ])
      .execute();

    await db.schema
      .createTable("group_suggestions")
      .addColumn("id", "text", (column: wr<ColumnDefinitionBuilder>) =>
        column.primaryKey(),
      )
      .addColumn("group_id", "text", (column: wr<ColumnDefinitionBuilder>) =>
        column.references("paid_groups.id").onDelete("cascade").notNull(),
      )
      .addColumn(
        "assignment_id",
        "text",
        (column: wr<ColumnDefinitionBuilder>) => column.notNull(),
      )
      .addColumn("target_key", "text", (column: wr<ColumnDefinitionBuilder>) =>
        column.notNull(),
      )
      .addColumn("text", "text", (column: wr<ColumnDefinitionBuilder>) =>
        column.notNull(),
      )
      .addColumn(
        "assignment_epoch",
        "integer",
        (column: wr<ColumnDefinitionBuilder>) => column.notNull(),
      )
      .addForeignKeyConstraint(
        "suggestions_assignment_group_fk",
        ["assignment_id", "group_id"],
        "chat_assignments",
        ["id", "group_id"],
        (constraint: wr<import("kysely").ForeignKeyConstraintBuilder>) =>
          constraint.onDelete("cascade"),
      )
      .addUniqueConstraint("group_suggestions_target_unique", [
        "group_id",
        "target_key",
      ])
      .execute();

    await db.schema
      .createTable("suggestion_dependencies")
      .addColumn(
        "suggestion_id",
        "text",
        (column: wr<ColumnDefinitionBuilder>) =>
          column
            .references("group_suggestions.id")
            .onDelete("cascade")
            .notNull(),
      )
      .addColumn(
        "owner_tenant_id",
        "text",
        (column: wr<ColumnDefinitionBuilder>) => column.notNull(),
      )
      .addColumn("memory_id", "text", (column: wr<ColumnDefinitionBuilder>) =>
        column.notNull(),
      )
      .addPrimaryKeyConstraint("suggestion_dependencies_pk", [
        "suggestion_id",
        "owner_tenant_id",
        "memory_id",
      ])
      .execute();
  },

  async down(db: wr<Kysely<Record<string, unknown>>>) {
    await db.schema.dropTable("suggestion_dependencies").ifExists().execute();
    await db.schema.dropTable("group_suggestions").ifExists().execute();
    await db.schema.dropTable("chat_assignments").ifExists().execute();
    await db.schema.dropTable("memberships").ifExists().execute();
    await db.schema.dropTable("paid_groups").ifExists().execute();
  },
};
