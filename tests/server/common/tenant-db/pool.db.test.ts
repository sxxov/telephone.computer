import { EMBEDDING_DIMS } from "@server/common/llm/tasks";
import { LibsqlError, type Client } from "@libsql/client";
import { tenantMigrations } from "@server/common/tenant-db/migrate";
import { createTenantPool } from "@server/common/tenant-db/pool";
import type { TenantSchema } from "@server/common/tenant-db/schema";
import { expect, test } from "bun:test";
import type { Kysely } from "kysely";
import { makeTenantDb } from "../../../support/tenant-db-fixture";

test("normal admission rejects an empty database and bootstrap makes it readable", async () => {
  const fixture = await makeTenantDb();
  let called = false;
  try {
    expect(
      await fixture.pool.read("empty-tenant", fixture.signal, async () => {
        called = true;
        return "unexpected";
      }),
    ).toEqual({ kind: "schema_unsupported" });
    expect(
      await fixture.pool.write("empty-tenant", fixture.signal, async () => {
        called = true;
        return "unexpected";
      }),
    ).toEqual({ kind: "schema_unsupported" });
    expect(called).toBe(false);
    expect(
      await fixture.pool.migrate("empty-tenant", 1, fixture.signal),
    ).toEqual({ kind: "migrated", schemaVersion: 1 });
    expect(
      await fixture.pool.read("empty-tenant", fixture.signal, (db) =>
        db.selectFrom("schema_migrations").select("version").execute(),
      ),
    ).toEqual({ kind: "ready", value: [{ version: 1 }] });
  } finally {
    await fixture.cleanup();
  }
});

test("concurrent opens of one key share a single resolved live client", async () => {
  const fixture = await makeTenantDb();
  const started = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const clients: Client[] = [];
  let resolutions = 0;
  const pool = createTenantPool(
    {
      resolve: async (tenantId: string, access: "read" | "write") => {
        resolutions += 1;
        started.resolve();
        await release.promise;
        return fixture.provider.resolve(tenantId, access);
      },
    },
    fixture.clock,
    {
      capacity: 1,
      renewBeforeMs: 60_000,
      busyTimeoutMs: 5000,
      requestTimeoutMs: 10_000,
    },
    { oldestSchema: 1, readerVersion: 1 },
    tenantMigrations(EMBEDDING_DIMS),
    fixture.logger,
  );
  const work = async (_db: Kysely<TenantSchema>, client: Client) => {
    clients.push(client);
    return client.closed;
  };
  const reads = [
    pool.read("tenant-1", fixture.signal, work),
    pool.read("tenant-1", fixture.signal, work),
  ];
  try {
    await started.promise;
    expect(resolutions).toBe(1);
    release.resolve();
    expect(await Promise.all(reads)).toEqual([
      { kind: "ready", value: false },
      { kind: "ready", value: false },
    ]);
    expect(clients[0]).toBe(clients[1]);
  } finally {
    release.resolve();
    await Promise.allSettled(reads);
    await pool.close();
    await fixture.cleanup();
  }
});

test("tokens renew at the threshold and expired clients are never reused", async () => {
  const fixture = await makeTenantDb();
  const resolved: string[] = [];
  const clients: Client[] = [];
  const provider = {
    resolve: async (tenantId: string, access: "read" | "write") => {
      resolved.push(access);
      const target = await fixture.provider.resolve(tenantId, access);
      return { ...target, expiresAt: fixture.clock.now() + 120_000 };
    },
  };
  const pool = createTenantPool(
    provider,
    fixture.clock,
    {
      capacity: 2,
      renewBeforeMs: 60_000,
      busyTimeoutMs: 5000,
      requestTimeoutMs: 10_000,
    },
    { oldestSchema: 1, readerVersion: 1 },
    tenantMigrations(EMBEDDING_DIMS),
    fixture.logger,
  );
  const read = () =>
    pool.read("tenant-1", fixture.signal, async (_db, client) => {
      clients.push(client);
      return client.closed;
    });
  try {
    expect(await read()).toEqual({ kind: "ready", value: false });
    fixture.clock.advance(59_999);
    await read();
    expect(clients[1]).toBe(clients[0]);
    fixture.clock.advance(1);
    await read();
    expect(clients[2]).not.toBe(clients[0]);
    expect(clients[0]?.closed).toBe(true);
    fixture.clock.advance(120_000);
    expect(await read()).toEqual({ kind: "ready", value: false });
    expect(clients[3]).not.toBe(clients[2]);
    expect(clients[2]?.closed).toBe(true);
    expect(resolved).toEqual(["read", "read", "read"]);
  } finally {
    await pool.close();
    await fixture.cleanup();
  }
});

test("read and write clients are separate and LRU eviction closes the idle client", async () => {
  const fixture = await makeTenantDb();
  await fixture.pool.migrate("tenant-2", 1, fixture.signal);
  const accesses: string[] = [];
  const clients: Client[] = [];
  const provider = {
    resolve: async (tenantId: string, access: "read" | "write") => {
      accesses.push(`${tenantId}:${access}`);
      return fixture.provider.resolve(tenantId, access);
    },
  };
  const pool = createTenantPool(
    provider,
    fixture.clock,
    {
      capacity: 2,
      renewBeforeMs: 60_000,
      busyTimeoutMs: 5000,
      requestTimeoutMs: 10_000,
    },
    { oldestSchema: 1, readerVersion: 1 },
    tenantMigrations(EMBEDDING_DIMS),
    fixture.logger,
  );
  const capture = async (_db: Kysely<TenantSchema>, client: Client) => {
    clients.push(client);
    return client.closed;
  };
  try {
    await pool.read("tenant-1", fixture.signal, capture);
    await pool.write("tenant-1", fixture.signal, capture);
    expect(clients[0]).not.toBe(clients[1]);
    await pool.read("tenant-1", fixture.signal, capture);
    expect(clients[2]).toBe(clients[0]);
    await pool.read("tenant-2", fixture.signal, capture);
    expect(clients[1]?.closed).toBe(true);
    expect(clients[0]?.closed).toBe(false);
    expect(clients[3]?.closed).toBe(false);
    expect(accesses).toEqual([
      "tenant-1:read",
      "tenant-1:write",
      "tenant-2:read",
    ]);
  } finally {
    await pool.close();
    expect(clients.every((client) => client.closed)).toBe(true);
    await fixture.cleanup();
  }
});

test("capacity pressure and close preserve active callback handles until settlement", async () => {
  const fixture = await makeTenantDb();
  await fixture.pool.migrate("tenant-2", 1, fixture.signal);
  const pool = createTenantPool(
    fixture.provider,
    fixture.clock,
    {
      capacity: 1,
      renewBeforeMs: 60_000,
      busyTimeoutMs: 5000,
      requestTimeoutMs: 10_000,
    },
    { oldestSchema: 1, readerVersion: 1 },
    tenantMigrations(EMBEDDING_DIMS),
    fixture.logger,
  );
  const started = Promise.withResolvers<Client>();
  const release = Promise.withResolvers<void>();
  const active = pool.read("tenant-1", fixture.signal, async (_db, client) => {
    started.resolve(client);
    await release.promise;
    return Number(
      (await client.execute("SELECT 1 AS value")).rows[0]?.["value"],
    );
  });
  try {
    const first = await started.promise;
    expect(
      await pool.read(
        "tenant-2",
        fixture.signal,
        async (_db, client) => client.closed,
      ),
    ).toEqual({ kind: "ready", value: false });
    expect(first.closed).toBe(false);
    let closed = false;
    const stopping = pool.close().then(() => {
      closed = true;
    });
    expect(closed).toBe(false);
    expect(first.closed).toBe(false);
    release.resolve();
    expect(await active).toEqual({ kind: "ready", value: 1 });
    await stopping;
    expect(first.closed).toBe(true);
    expect(closed).toBe(true);
  } finally {
    release.resolve();
    await active;
    await pool.close();
    await fixture.cleanup();
  }
});

test("file write recovery retries the callback with fresh live handles", async () => {
  const fixture = await makeTenantDb();
  const clients: Client[] = [];
  try {
    const result = await fixture.pool.write(
      "tenant-1",
      fixture.signal,
      async (db, client) => {
        clients.push(client);
        if (clients.length === 1)
          throw new LibsqlError("Injected file conflict", "SQLITE_BUSY");
        return db.selectFrom("schema_migrations").select("version").execute();
      },
      {
        attempts: 2,
        baseMs: 1,
        maxMs: 1,
        random: () => 0,
        sleep: () => Promise.resolve(),
      },
    );
    expect(result).toEqual({
      kind: "ready",
      value: tenantMigrations(EMBEDDING_DIMS).map(({ version }) => ({
        version,
      })),
    });
    expect(clients).toHaveLength(2);
    expect(clients[0]).not.toBe(clients[1]);
    expect(clients[0]?.closed).toBe(true);
    expect(clients[1]?.closed).toBe(false);
  } finally {
    await fixture.cleanup();
  }
});

test("read clients enforce read-only access and closed pools cannot reacquire migrations", async () => {
  const fixture = await makeTenantDb();
  let resolutions = 0;
  const pool = createTenantPool(
    {
      resolve: (tenantId: string, access: "read" | "write") => {
        resolutions += 1;
        return fixture.provider.resolve(tenantId, access);
      },
    },
    fixture.clock,
    {
      capacity: 1,
      renewBeforeMs: 60_000,
      busyTimeoutMs: 5000,
      requestTimeoutMs: 10_000,
    },
    { oldestSchema: 1, readerVersion: 1 },
    tenantMigrations(EMBEDDING_DIMS),
    fixture.logger,
  );
  try {
    await expect(
      pool.read("tenant-1", fixture.signal, (db) =>
        db
          .insertInto("write_fences")
          .values({ chat_key: "readonly", generation: 1 })
          .execute(),
      ),
    ).rejects.toThrow();
    expect(
      await pool.read("tenant-1", fixture.signal, (db) =>
        db.selectFrom("write_fences").selectAll().execute(),
      ),
    ).toEqual({ kind: "ready", value: [] });
    const beforeClose = resolutions;
    await pool.close();
    await expect(pool.migrate("tenant-1", 1, fixture.signal)).rejects.toThrow();
    expect(resolutions).toBe(beforeClose);
  } finally {
    await pool.close();
    await fixture.cleanup();
  }
});

test("a caller that stops waiting for an open leaves it to finish and cache its client for the next call", async () => {
  const fixture = await makeTenantDb();
  const release = Promise.withResolvers<void>();
  let resolutions = 0;
  const pool = createTenantPool(
    {
      resolve: async (tenantId: string, access: "read" | "write") => {
        resolutions += 1;
        await release.promise;
        return fixture.provider.resolve(tenantId, access);
      },
    },
    fixture.clock,
    {
      capacity: 2,
      renewBeforeMs: 60_000,
      busyTimeoutMs: 5000,
      requestTimeoutMs: 10_000,
    },
    { oldestSchema: 1, readerVersion: 1 },
    tenantMigrations(EMBEDDING_DIMS),
    fixture.logger,
  );
  const clients: Client[] = [];
  const capture = async (_db: Kysely<TenantSchema>, client: Client) => {
    clients.push(client);
    return client.closed;
  };
  try {
    const caller = new AbortController();
    const waiting = pool.read("tenant-1", caller.signal, capture).then(
      () => "answered",
      (error: unknown) => (error instanceof Error ? error.message : "failed"),
    );
    caller.abort(new Error("caller deadline"));
    // The caller is answered while its open still waits on the provider (a second bounds a regression).
    const unanswered = Bun.sleep(1000).then(() => "still waiting");
    expect(await Promise.race([waiting, unanswered])).toBe("caller deadline");
    expect(resolutions).toBe(1);
    release.resolve();
    expect(await pool.read("tenant-1", fixture.signal, capture)).toEqual({
      kind: "ready",
      value: false,
    });
    expect(resolutions).toBe(1);
  } finally {
    release.resolve();
    await pool.close();
    await fixture.cleanup();
  }
});

test("work its caller's signal ends keeps the client; any other failure retires it", async () => {
  const fixture = await makeTenantDb();
  let resolutions = 0;
  const pool = createTenantPool(
    {
      resolve: (tenantId: string, access: "read" | "write") => {
        resolutions += 1;
        return fixture.provider.resolve(tenantId, access);
      },
    },
    fixture.clock,
    {
      capacity: 2,
      renewBeforeMs: 60_000,
      busyTimeoutMs: 5000,
      requestTimeoutMs: 10_000,
    },
    { oldestSchema: 1, readerVersion: 1 },
    tenantMigrations(EMBEDDING_DIMS),
    fixture.logger,
  );
  const clients: Client[] = [];
  try {
    const caller = new AbortController();
    // A remote request the caller's deadline ends rejects with the signal's reason, possibly wrapped.
    await expect(
      pool.read("tenant-1", caller.signal, async (_db, client) => {
        clients.push(client);
        caller.abort(new Error("owner timeout"));
        throw new Error("request ended", { cause: caller.signal.reason });
      }),
    ).rejects.toThrow("request ended");
    await pool.read("tenant-1", fixture.signal, async (_db, client) => {
      clients.push(client);
    });
    expect(clients[1]).toBe(clients[0]);
    expect(clients[0]?.closed).toBe(false);
    expect(resolutions).toBe(1);
    await expect(
      pool.read("tenant-1", fixture.signal, async () => {
        throw new Error("statement failed");
      }),
    ).rejects.toThrow("statement failed");
    await pool.read("tenant-1", fixture.signal, async (_db, client) => {
      clients.push(client);
    });
    expect(clients[2]).not.toBe(clients[0]);
    expect(resolutions).toBe(2);
  } finally {
    await pool.close();
    await fixture.cleanup();
  }
});
