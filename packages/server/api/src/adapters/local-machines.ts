import { Database } from "bun:sqlite";
import { AppError, errorFields } from "@server/common/platform/errors";
import type { createLogger } from "@server/common/platform/logger";
import { type } from "arktype";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, renameSync, rmSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import type { FlyMachines, Machine, MachineWaitState } from "./fly-machines";
import type { WorkerMachineConfig } from "./worker-machine-config";

type LocalOptions = {
  /** Holds the registry file and each machine's scratch directory. */
  root: string;
  /** Absolute path of the worker entrypoint each machine runs with Bun. */
  entrypoint: string;
  /** Extra environment for every worker process, for local development only. */
  env: Readonly<Record<string, string>>;
};
type Child = ReturnType<typeof Bun.spawn>;

const Row = type({
  id: "string",
  name: "string",
  state: "'created' | 'started' | 'stopped' | 'destroyed'",
  boot_id: "string | null",
  pid: "number | null",
});
type Row = typeof Row.infer;
const Port = type({ port: "number.integer > 0" });
// Two API replicas share the registry; a writer waits briefly for the other.
const REGISTRY_BUSY_TIMEOUT_MS = 5000;
// Machines share the host's network, so each boot records the loopback port it serves on.
// The machine lifecycle log is in registry write order across replicas; a boot's own exit records its exit code.
const REGISTRY_SCHEMA = `CREATE TABLE machines (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, state TEXT NOT NULL,
    boot_id TEXT, pid INTEGER, image TEXT NOT NULL, port INTEGER);
  CREATE TABLE machine_events (
    seq INTEGER PRIMARY KEY, machine_id TEXT NOT NULL, kind TEXT NOT NULL,
    boot_id TEXT, pid INTEGER, port INTEGER, exit_code INTEGER);`;

function errno(error: unknown, code: string): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === code
  );
}

/** Sends a signal; false when the process no longer exists. */
function signalProcess(pid: number, signal: "SIGKILL" | 0): boolean {
  try {
    process.kill(pid, signal);
    return true;
  } catch (error) {
    if (errno(error, "ESRCH")) return false;
    if (errno(error, "EPERM")) return true;
    throw error;
  }
}

/**
 * A free loopback port for one boot. Fly gives each machine its own address;
 * local machines share the host, so each process gets its own port.
 */
function loopbackPort(): number {
  const probe = Bun.listen({
    hostname: "127.0.0.1",
    port: 0,
    socket: { data: () => undefined },
  });
  const port = probe.port;
  probe.stop(true);
  return port;
}

/**
 * Opens the registry every replica on the host shares, at
 * `<root>/registry/registry.sqlite`. A missing registry is built in a private
 * directory, already in WAL mode, and renamed into place; a rename onto an
 * existing directory fails, so exactly one draft wins. Replicas therefore never
 * convert the shared file to WAL at once: that conversion upgrades a read lock
 * to a write lock, and SQLite does not call the busy handler for the upgrade.
 * (A hard link would publish the file too, but macOS SQLite fails reads with
 * SQLITE_IOERR_VNODE when the draft's second name is removed under it.)
 */
function openRegistry(root: string): Database {
  const directory = join(root, "registry");
  if (!existsSync(directory)) {
    const draft = join(root, `registry-${randomBytes(8).toString("hex")}`);
    mkdirSync(draft);
    const created = new Database(join(draft, "registry.sqlite"), {
      create: true,
      strict: true,
    });
    try {
      created.exec("PRAGMA journal_mode = WAL");
      created.exec(REGISTRY_SCHEMA);
    } finally {
      created.close();
    }
    try {
      renameSync(draft, directory);
    } catch (error) {
      // Another replica published its registry first; this draft is discarded.
      if (!errno(error, "ENOTEMPTY") && !errno(error, "EEXIST")) throw error;
      rmSync(draft, { recursive: true, force: true });
    }
  }
  const db = new Database(join(directory, "registry.sqlite"), { strict: true });
  db.exec(`PRAGMA busy_timeout = ${REGISTRY_BUSY_TIMEOUT_MS}`);
  return db;
}

function view(row: r<Row>): Machine {
  return {
    id: row.id,
    name: row.name,
    state: row.state,
    instanceId: row.boot_id,
  };
}

/**
 * Local stand-in for the Machines API (C73): each machine is a Bun process with
 * its own scratch directory and boot id. The registry is a SQLite file shared
 * by every API replica on the host, so it survives an API `kill -9`.
 */
class LocalMachines implements FlyMachines {
  readonly #root: string;
  readonly #entrypoint: string;
  readonly #env: Readonly<Record<string, string>>;
  readonly #db: Database;
  readonly #children = new Map<string, Child>();
  readonly #logger: r<ReturnType<typeof createLogger>>;

  constructor(
    options: r<LocalOptions>,
    logger: r<ReturnType<typeof createLogger>>,
  ) {
    if (!isAbsolute(options.root) || !isAbsolute(options.entrypoint))
      throw new TypeError("Local machine paths must be absolute");
    this.#root = options.root;
    this.#entrypoint = options.entrypoint;
    this.#env = options.env;
    this.#logger = logger;
    mkdirSync(options.root, { recursive: true });
    this.#db = openRegistry(options.root);
  }

  #row(id: string): Row | undefined {
    const row: unknown = this.#db
      .query("SELECT id, name, state, boot_id, pid FROM machines WHERE id = ?")
      .get(id);
    return row === null || row === undefined ? undefined : Row.assert(row);
  }

  #event(
    id: string,
    kind: string,
    bootId: string | null,
    pid: number | null,
    extra: r<{ port?: number; exitCode?: number }> = {},
  ) {
    this.#db
      .query(
        "INSERT INTO machine_events (machine_id, kind, boot_id, pid, port, exit_code) VALUES (?, ?, ?, ?, ?, ?)",
      )
      .run(id, kind, bootId, pid, extra.port ?? null, extra.exitCode ?? null);
  }

  /** Kills the current boot; its scratch directory goes with the next boot or destroy. */
  #kill(row: r<Row>): void {
    if (row.state !== "started" || row.pid === null) return;
    signalProcess(row.pid, "SIGKILL");
    this.#event(row.id, "stopped", row.boot_id, row.pid);
  }

  #spawn(id: string, config: r<WorkerMachineConfig>) {
    const bootId = randomBytes(8).toString("hex");
    const port = loopbackPort();
    const scratch = join(this.#root, "machines", id, "scratch");
    rmSync(scratch, { recursive: true, force: true });
    mkdirSync(scratch, { recursive: true });
    const child = Bun.spawn(
      [process.execPath, "--no-env-file", this.#entrypoint],
      {
        cwd: scratch,
        env: {
          ...this.#env,
          ...config.env,
          // Local machines share the host, so each serves on its own loopback port.
          HOST: "127.0.0.1",
          PORT: String(port),
          SCRATCH_DIR: scratch,
          BOOT_ID: bootId,
        },
        stdin: "ignore",
        stdout: "inherit",
        stderr: "inherit",
      },
    );
    this.#children.set(bootId, child);
    void child.exited.then(
      (code) => {
        this.#exited(id, bootId, code);
      },
      (error: unknown) => {
        this.#logger.error("local.machines_failed", {
          kind: "exit",
          machineId: id,
          ...errorFields(error),
        });
      },
    );
    return { bootId, pid: child.pid, port };
  }

  #exited(id: string, bootId: string, exitCode?: number): void {
    this.#children.delete(bootId);
    const changed = this.#db
      .query(
        "UPDATE machines SET state = 'stopped', pid = NULL WHERE id = ? AND boot_id = ? AND state = 'started'",
      )
      .run(id, bootId);
    if (changed.changes === 1)
      this.#event(id, "stopped", bootId, null, {
        ...(exitCode === undefined ? {} : { exitCode }),
      });
  }

  /** A boot this replica did not spawn is stopped once its process is gone. */
  #refresh(row: r<Row>): Row {
    if (
      row.state !== "started" ||
      row.pid === null ||
      row.boot_id === null ||
      this.#children.has(row.boot_id) ||
      signalProcess(row.pid, 0)
    )
      return row;
    this.#exited(row.id, row.boot_id);
    return { ...row, state: "stopped", pid: null };
  }

  async create(
    name: string,
    config: r<WorkerMachineConfig>,
    signal: AbortSignal,
  ) {
    signal.throwIfAborted();
    const id = randomBytes(7).toString("hex");
    this.#db.transaction(() => {
      this.#db
        .query(
          "INSERT INTO machines (id, name, state, image) VALUES (?, ?, 'created', ?)",
        )
        .run(id, name, config.image);
      this.#event(id, "created", null, null);
    })();
    this.#logger.info("local.machines", { kind: "create", machineId: id });
    return view({ id, name, state: "created", boot_id: null, pid: null });
  }

  async update(
    id: string,
    config: r<WorkerMachineConfig>,
    signal: AbortSignal,
  ) {
    signal.throwIfAborted();
    const updated = this.#db
      .transaction(() => {
        const row = this.#row(id);
        if (row === undefined || row.state === "destroyed")
          throw new AppError("local_machine_not_found", {});
        this.#kill(row);
        const boot = this.#spawn(id, config);
        try {
          this.#db
            .query(
              "UPDATE machines SET state = 'started', boot_id = ?, pid = ?, image = ?, port = ? WHERE id = ?",
            )
            .run(boot.bootId, boot.pid, config.image, boot.port, id);
          this.#event(id, "booted", boot.bootId, boot.pid, { port: boot.port });
        } catch (error) {
          // An unrecorded boot must not outlive the rolled-back registry write.
          signalProcess(boot.pid, "SIGKILL");
          throw error;
        }
        return {
          ...row,
          state: "started" as const,
          boot_id: boot.bootId,
          pid: boot.pid,
        };
      })
      .immediate();
    this.#logger.info("local.machines", { kind: "update", machineId: id });
    return view(updated);
  }

  async get(id: string, signal: AbortSignal) {
    signal.throwIfAborted();
    const row = this.#row(id);
    return row === undefined ? null : view(this.#refresh(row));
  }

  async waitFor(
    id: string,
    state: MachineWaitState,
    signal: AbortSignal,
    instanceId?: string,
  ): Promise<void> {
    signal.throwIfAborted();
    const row = this.#row(id);
    if (row === undefined) throw new AppError("local_machine_not_found", {});
    const bootId = instanceId ?? row.boot_id;
    if (state === "started") {
      // Local boots are synchronous: an update returns after its process spawned.
      const booted = this.#db
        .query(
          "SELECT 1 FROM machine_events WHERE machine_id = ? AND kind = 'booted' AND boot_id = ?",
        )
        .get(id, bootId);
      if (booted === null || booted === undefined)
        throw new AppError("local_machine_not_started", {});
      return;
    }
    const child = bootId === null ? undefined : this.#children.get(bootId);
    if (child === undefined) {
      if (this.#refresh(row).state === "started" && row.boot_id === bootId)
        throw new AppError("local_machine_not_owned", {});
      return;
    }
    const aborted = Promise.withResolvers<never>();
    const abort = () => aborted.reject(signal.reason);
    signal.addEventListener("abort", abort, { once: true });
    try {
      await Promise.race([child.exited, aborted.promise]);
    } finally {
      signal.removeEventListener("abort", abort);
    }
  }

  async destroy(id: string, signal: AbortSignal) {
    signal.throwIfAborted();
    this.#db
      .transaction(() => {
        const row = this.#row(id);
        if (row === undefined || row.state === "destroyed") return;
        this.#kill(row);
        rmSync(join(this.#root, "machines", id), {
          recursive: true,
          force: true,
        });
        this.#db
          .query(
            "UPDATE machines SET state = 'destroyed', pid = NULL WHERE id = ?",
          )
          .run(id);
        this.#event(id, "destroyed", row.boot_id, null);
      })
      .immediate();
    this.#logger.info("local.machines", { kind: "destroy", machineId: id });
  }

  /** The loopback port the machine's current boot serves on; null when it is not running. */
  port(id: string): number | null {
    const row: unknown = this.#db
      .query("SELECT port FROM machines WHERE id = ? AND state = 'started'")
      .get(id);
    const port = Port(row);
    return port instanceof type.errors ? null : port.port;
  }

  async list(signal: AbortSignal) {
    signal.throwIfAborted();
    const rows: unknown[] = this.#db
      .query(
        "SELECT id, name, state, boot_id, pid FROM machines WHERE state <> 'destroyed' ORDER BY id",
      )
      .all();
    return rows.map((row) => view(this.#refresh(Row.assert(row))));
  }
}

export function createLocalMachines(
  options: r<LocalOptions>,
  logger: r<ReturnType<typeof createLogger>>,
): FlyMachines & Pick<LocalMachines, "port"> {
  return new LocalMachines(options, logger);
}
