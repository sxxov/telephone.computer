import { SqliteAdapter } from "kysely";
import { LibsqlDialect } from "kysely-libsql";

class TransactionalSqliteAdapter extends SqliteAdapter {
  // SQLite DDL is transactional; Kysely's SqliteAdapter reports false, so the Migrator would skip its transaction and leave partial state (rollback test)
  override get supportsTransactionalDdl(): boolean {
    return true;
  }
}

export class ControlDbDialect extends LibsqlDialect {
  override createAdapter(): SqliteAdapter {
    return new TransactionalSqliteAdapter();
  }
}
