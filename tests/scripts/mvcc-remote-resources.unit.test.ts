import assert from "node:assert/strict";
import { describe, expect, test } from "bun:test";
import { ArkErrors, type } from "arktype";
import { readRemoteEnv } from "../../scripts/mvcc-spike/remote-env";
import { withRemoteDatabases } from "../../scripts/mvcc-spike/remote-resources";
import { createSpikeReport as createReport } from "../../scripts/mvcc-spike/report";

function createSpikeReport() {
  return createReport({
    stageTimeoutMs: () => 1000,
    candidate: "synthetic-platform",
    topology: { connectionSuites: "fake_http", nativeProbe: "not_run" },
    uncertainties: [],
  });
}

const env = {
  TURSO_ORGANIZATION: "spike-org",
  TURSO_GROUP: "spike-group",
  TURSO_GROUP_API_TOKEN: "synthetic-management-secret",
};
const scopedToken = "synthetic-scoped-database-secret";
const CreateBody = type({
  name: "string",
  "group?": "string",
  "use_tursodb?": "boolean",
});
type StoredDatabase = {
  id: string;
  name: string;
  engine: "libsql" | "tursodb";
};
type Mode =
  | "success"
  | "preflight_collision"
  | "post_collision"
  | "lost_response"
  | "lost_wrong_engine"
  | "lost_inspection_failed"
  | "ambiguous_5xx"
  | "engine_mismatch"
  | "missing_type_baseline"
  | "lost_missing_type"
  | "invalid_inspection_hosts"
  | "foreign_inspection_group"
  | "invalid_body"
  | "conflicting_aliases"
  | "delete_failed";

class FakePlatform {
  readonly databases = new Map<string, StoredDatabase>();
  readonly calls: string[] = [];
  readonly created: string[] = [];
  readonly deleted: string[] = [];
  readonly #mode: Mode;

  constructor(mode: Mode = "success") {
    this.#mode = mode;
  }

  async handle(request: Request): Promise<Response> {
    const url = new URL(request.url);
    this.calls.push(`${request.method} ${url.pathname}`);
    expect(url.origin).toBe("https://api.turso.tech");
    expect(request.headers.get("authorization")).toBe(
      `Bearer ${env.TURSO_GROUP_API_TOKEN}`,
    );
    const base = "/v1/organizations/spike-org";
    if (request.method === "POST" && url.pathname === `${base}/databases`)
      return this.#create(request);
    const prefix = `${base}/databases/`;
    if (!url.pathname.startsWith(prefix))
      throw new Error("Unexpected fake platform route");
    const suffix = url.pathname.slice(prefix.length);
    const [rawName, tokenRoute, tokenAction] = suffix.split("/");
    const name = rawName ?? "";
    if (!/^spike-(mvcc-c|libsql-b)-[a-f0-9]{32}$/.test(name))
      throw new Error("Foreign database requested");
    if (
      request.method === "POST" &&
      tokenRoute === "auth" &&
      tokenAction === "tokens"
    ) {
      expect(this.databases.has(name)).toBe(true);
      expect(url.searchParams.get("authorization")).toBe("full-access");
      return Response.json({ jwt: scopedToken });
    }
    if (tokenRoute !== undefined)
      throw new Error("Unexpected fake database subroute");
    if (request.method === "GET") return this.#inspect(name);
    if (request.method === "DELETE") {
      if (this.#mode === "delete_failed" && name.startsWith("spike-mvcc-c-"))
        return new Response(null, { status: 403 });
      this.deleted.push(name);
      this.databases.delete(name);
      return new Response(null, { status: 200 });
    }
    throw new Error("Unexpected fake database method");
  }

  async #create(request: Request): Promise<Response> {
    const parsed = CreateBody(await request.json());
    if (parsed instanceof ArkErrors)
      throw new Error("Invalid fake create request");
    const candidate = parsed.use_tursodb === true;
    expect(parsed.group).toBe("spike-group");
    expect(parsed.use_tursodb).toBe(parsed.name.startsWith("spike-mvcc-c-"));
    const database: StoredDatabase = {
      id: `owned-${this.created.length}`,
      name: parsed.name,
      engine: candidate ? "tursodb" : "libsql",
    };
    if (this.#mode === "post_collision") {
      this.databases.set(parsed.name, { ...database, id: "foreign-id" });
      return new Response(null, { status: 409 });
    }
    this.databases.set(parsed.name, database);
    this.created.push(parsed.name);
    if (this.#mode === "lost_wrong_engine" || this.#mode === "engine_mismatch")
      this.databases.set(parsed.name, { ...database, engine: "libsql" });
    if (
      this.#mode === "lost_response" ||
      this.#mode === "lost_wrong_engine" ||
      this.#mode === "lost_inspection_failed" ||
      this.#mode === "lost_missing_type"
    )
      throw new Error("Synthetic transport response loss");
    if (this.#mode === "ambiguous_5xx")
      return new Response(null, { status: 500 });
    if (this.#mode === "invalid_body") return Response.json({ database: {} });
    const identity = {
      DbId: database.id,
      Name: parsed.name,
      Hostname: "spike.example.invalid",
    };
    if (this.#mode === "conflicting_aliases")
      return Response.json({
        database: {
          ...identity,
          dbId: "different-id",
          name: parsed.name,
          hostname: "other.invalid",
        },
      });
    return Response.json({ database: identity });
  }

  #inspect(name: string): Response {
    if (this.#mode === "lost_inspection_failed" && this.created.length !== 0)
      throw new Error("Synthetic inspection failure");
    if (this.#mode === "preflight_collision" && this.created.length === 0)
      this.databases.set(name, { id: "foreign-id", name, engine: "tursodb" });
    const database = this.databases.get(name);
    return database === undefined
      ? new Response(null, { status: 404 })
      : Response.json({
          database: {
            DbId: database.id,
            Name: name,
            Hostname:
              this.#mode === "invalid_inspection_hosts"
                ? { unused: true }
                : "spike.example.invalid",
            hostname:
              this.#mode === "invalid_inspection_hosts"
                ? [null]
                : "spike.example.invalid",
            group:
              this.#mode === "foreign_inspection_group"
                ? "foreign-group"
                : "spike-group",
            ...((this.#mode === "missing_type_baseline" &&
              name.startsWith("spike-libsql-b-")) ||
            this.#mode === "lost_missing_type"
              ? {}
              : { database_type: database.engine }),
          },
        });
  }
}

describe("P1-02c remote resource ownership", () => {
  test("accepts actual dual-hostname inspection, creates exactly two engines and verifies deletion after client close", async () => {
    const platform = new FakePlatform();
    const report = createSpikeReport();
    const result = await withRemoteDatabases(
      env,
      report,
      async (databases) => {
        expect(databases.turso_mvcc_remote.authToken).toBe(scopedToken);
        expect(databases.libsql_remote.authToken).toBe(scopedToken);
        expect(databases.turso_mvcc_remote.name).not.toBe(
          databases.libsql_remote.name,
        );
        expect(platform.deleted).toHaveLength(0);
        platform.calls.push("callback_clients_closed");
        return "complete";
      },
      (request) => platform.handle(request),
    );
    expect(result).toBe("complete");
    expect(platform.created).toHaveLength(2);
    expect(platform.deleted).toHaveLength(2);
    expect(platform.databases.size).toBe(0);
    expect(
      platform.calls.findIndex((call) => call.startsWith("DELETE ")),
    ).toBeGreaterThan(platform.calls.indexOf("callback_clients_closed"));
    const serialized = JSON.stringify(report.finish());
    expect(serialized).not.toContain(env.TURSO_GROUP_API_TOKEN);
    expect(serialized).not.toContain(scopedToken);
    expect(serialized).not.toContain("spike.example.invalid");
    expect(serialized).toContain('"verifiedMissing":true');
  });

  test("malformed unused inspection hosts cannot prevent positively owned cleanup", async () => {
    const platform = new FakePlatform("invalid_inspection_hosts");
    const report = createSpikeReport();
    await withRemoteDatabases(
      env,
      report,
      async (databases) => {
        expect(databases.turso_mvcc_remote.url).toBe(
          "https://spike.example.invalid",
        );
        expect(databases.libsql_remote.url).toBe(
          "https://spike.example.invalid",
        );
      },
      (request) => platform.handle(request),
    );
    expect(platform.created).toHaveLength(2);
    expect(platform.deleted).toHaveLength(2);
    expect(platform.databases.size).toBe(0);
    expect(
      JSON.stringify(report.finish()).match(/"verifiedMissing":true/g),
    ).toHaveLength(2);
  });

  test("foreign core group prevents admission and deletion despite unused host metadata", async () => {
    const platform = new FakePlatform("foreign_inspection_group");
    await expect(
      withRemoteDatabases(
        env,
        createSpikeReport(),
        async () => {
          throw new Error("Workload must not run");
        },
        (request) => platform.handle(request),
      ),
    ).rejects.toThrow("spike_database_workload_and_cleanup_failed");
    expect(platform.created).toHaveLength(1);
    expect(platform.deleted).toHaveLength(0);
    expect(platform.databases.size).toBe(1);
  });

  test("cleans both resources after workload failure", async () => {
    const platform = new FakePlatform();
    await expect(
      withRemoteDatabases(
        env,
        createSpikeReport(),
        async () => {
          throw new Error("Synthetic workload failure");
        },
        (request) => platform.handle(request),
      ),
    ).rejects.toThrow("Synthetic workload failure");
    expect(platform.deleted).toHaveLength(2);
    expect(platform.databases.size).toBe(0);
  });

  for (const mode of ["preflight_collision", "post_collision"] as const) {
    test(`${mode} never adopts or deletes the foreign database`, async () => {
      const platform = new FakePlatform(mode);
      await expect(
        withRemoteDatabases(
          env,
          createSpikeReport(),
          async () => {
            throw new Error("Workload must not run");
          },
          (request) => platform.handle(request),
        ),
      ).rejects.toThrow("spike_database_create_failed");
      expect(platform.created).toHaveLength(0);
      expect(platform.deleted).toHaveLength(0);
      expect(platform.databases.size).toBe(1);
    });
  }

  for (const mode of [
    "invalid_body",
    "conflicting_aliases",
    "engine_mismatch",
  ] as const) {
    test(`${mode} retains successful-create ownership and cleans by exact inspection`, async () => {
      const platform = new FakePlatform(mode);
      await expect(
        withRemoteDatabases(
          env,
          createSpikeReport(),
          async () => {
            throw new Error("Workload must not run");
          },
          (request) => platform.handle(request),
        ),
      ).rejects.toThrow("spike_database_create_failed");
      expect(platform.created).toHaveLength(1);
      expect(platform.deleted).toEqual(platform.created);
      expect(platform.databases.size).toBe(0);
    });
  }

  for (const mode of ["lost_response", "ambiguous_5xx"] as const) {
    test(`${mode} reconciles exact engine for cleanup only without replay or workload`, async () => {
      const platform = new FakePlatform(mode);
      const report = createSpikeReport();
      await expect(
        withRemoteDatabases(
          env,
          report,
          async () => {
            throw new Error("Workload must not run");
          },
          (request) => platform.handle(request),
        ),
      ).rejects.toThrow("spike_database_create_failed");
      expect(platform.created).toHaveLength(1);
      expect(platform.deleted).toEqual(platform.created);
      expect(platform.databases.size).toBe(0);
      const name = platform.created[0];
      assert(
        name !== undefined,
        "Expected the fake creation to record its name",
      );
      expect(JSON.stringify(report.finish())).toContain(name);
      expect(JSON.stringify(report.finish())).toContain(
        "remote_resource_unresolved",
      );
    });
  }

  test("lost create response with wrong engine stays unresolved and never guesses deletion", async () => {
    const platform = new FakePlatform("lost_wrong_engine");
    const report = createSpikeReport();
    await expect(
      withRemoteDatabases(
        env,
        report,
        async () => {
          throw new Error("Workload must not run");
        },
        (request) => platform.handle(request),
      ),
    ).rejects.toThrow("spike_database_create_failed");
    expect(platform.created).toHaveLength(1);
    expect(platform.deleted).toHaveLength(0);
    expect(platform.databases.size).toBe(1);
    const name = platform.created[0];
    assert(name !== undefined, "Expected the fake creation to record its name");
    expect(JSON.stringify(report.finish())).toContain(name);
  });

  test("inspection failure retains the exact generated unresolved name for owner cleanup", async () => {
    const platform = new FakePlatform("lost_inspection_failed");
    const report = createSpikeReport();
    await expect(
      withRemoteDatabases(
        env,
        report,
        async () => {
          throw new Error("Workload must not run");
        },
        (request) => platform.handle(request),
      ),
    ).rejects.toThrow("spike_database_create_failed");
    expect(platform.deleted).toHaveLength(0);
    expect(platform.databases.size).toBe(1);
    const name = platform.created[0];
    assert(name !== undefined, "Expected the fake creation to record its name");
    expect(JSON.stringify(report.finish())).toContain(name);
    expect(JSON.stringify(report.finish())).toContain(
      "remote_resource_unresolved",
    );
  });

  test("missing engine witness rejects admission but cleans both positively owned databases", async () => {
    const platform = new FakePlatform("missing_type_baseline");
    const report = createSpikeReport();
    await expect(
      withRemoteDatabases(
        env,
        report,
        async () => {
          throw new Error("Workload must not run");
        },
        (request) => platform.handle(request),
      ),
    ).rejects.toThrow("spike_database_create_failed");
    expect(platform.created).toHaveLength(2);
    expect(platform.deleted).toHaveLength(2);
    expect(platform.databases.size).toBe(0);
    expect(
      JSON.stringify(report.finish()).match(/"verifiedMissing":true/g),
    ).toHaveLength(2);
  });

  test("missing engine witness after ambiguous create stays unresolved without guessed deletion", async () => {
    const platform = new FakePlatform("lost_missing_type");
    const report = createSpikeReport();
    await expect(
      withRemoteDatabases(
        env,
        report,
        async () => {
          throw new Error("Workload must not run");
        },
        (request) => platform.handle(request),
      ),
    ).rejects.toThrow("spike_database_create_failed");
    expect(platform.created).toHaveLength(1);
    expect(platform.deleted).toHaveLength(0);
    expect(platform.databases.size).toBe(1);
    const name = platform.created[0];
    assert(name !== undefined, "Expected the fake creation to record its name");
    expect(JSON.stringify(report.finish())).toContain(name);
  });

  test("changed ownership stops deletion while other owned cleanup still runs", async () => {
    const platform = new FakePlatform();
    await expect(
      withRemoteDatabases(
        env,
        createSpikeReport(),
        async (databases) => {
          const name = databases.turso_mvcc_remote.name;
          const database = platform.databases.get(name);
          if (database === undefined)
            throw new Error("Missing fake owned resource");
          platform.databases.set(name, {
            ...database,
            id: "foreign-replacement",
          });
        },
        (request) => platform.handle(request),
      ),
    ).rejects.toThrow("spike_database_cleanup_failed");
    expect(platform.deleted).toHaveLength(1);
    expect(platform.databases.size).toBe(1);
  });

  test("one rejected delete does not suppress cleanup of the other resource", async () => {
    const platform = new FakePlatform("delete_failed");
    await expect(
      withRemoteDatabases(
        env,
        createSpikeReport(),
        async () => undefined,
        (request) => platform.handle(request),
      ),
    ).rejects.toThrow("spike_database_cleanup_failed");
    expect(
      platform.calls.filter((call) => call.startsWith("DELETE ")),
    ).toHaveLength(2);
    expect(platform.deleted).toHaveLength(1);
    expect(platform.databases.size).toBe(1);
  });

  test("invalid Env reports key names without credential values", () => {
    expect(() => readRemoteEnv({ ...env, TURSO_GROUP: undefined })).toThrow(
      "TURSO_GROUP",
    );
    try {
      readRemoteEnv({ ...env, TURSO_GROUP: undefined });
    } catch (error) {
      expect(String(error)).not.toContain(env.TURSO_GROUP_API_TOKEN);
    }
  });
});
