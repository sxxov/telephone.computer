import type { createTenantQueries } from "@server/common/control-db/queries/tenants";
import type { Job, JobEffects } from "@server/common/control-db/queries/jobs";
import {
  ProvisionTenantPayload,
  ProvisionTenantProgress,
} from "@server/common/jobs/kinds";
import type { createJobLifecycle } from "@server/common/jobs/lifecycle";
import type { Clock } from "@server/common/platform/clock";
import { AppError } from "@server/common/platform/errors";
import type { createLogger } from "@server/common/platform/logger";
import type { createTenantPool } from "@server/common/tenant-db/pool";
import type {
  TursoPlatform,
  TursoDatabase,
} from "@server/common/tenant-db/turso-provider";
import type { ControlHandler } from "../schedulers/control-jobs";

export type TenantProvisioning =
  { kind: "file" } | { kind: "turso"; platform: TursoPlatform; group: string };

class ProvisionTenant {
  readonly #tenants;
  readonly #migrate;
  readonly #checkpoint;
  readonly #provisioning: r<TenantProvisioning>;
  readonly #targetVersion: number;
  readonly #logger;
  readonly #clock: Clock;

  constructor(
    tenants: r<ReturnType<typeof createTenantQueries>>,
    migrate: r<ReturnType<typeof createTenantPool>["migrate"]>,
    checkpoint: r<ReturnType<typeof createJobLifecycle>["checkpoint"]>,
    provisioning: r<TenantProvisioning>,
    targetVersion: number,
    logger: r<ReturnType<typeof createLogger>>,
    clock: Clock,
  ) {
    this.#tenants = tenants;
    this.#migrate = migrate;
    this.#checkpoint = checkpoint;
    this.#provisioning = provisioning;
    this.#targetVersion = targetVersion;
    this.#logger = logger;
    this.#clock = clock;
  }

  async #record(
    job: r<Job>,
    progress: r<ProvisionTenantProgress>,
    signal: AbortSignal,
    effects: JobEffects = [],
  ) {
    if (job.lease_owner === null) throw new AppError("job_lease_lost", {});
    const result = await this.#checkpoint(
      {
        jobId: job.id,
        owner: job.lease_owner,
        leaseGeneration: job.lease_generation,
        progress,
        effects,
      },
      signal,
    );
    if (result.kind === "lost") throw new AppError("job_lease_lost", {});
    this.#logger.info("tenant.provision_checkpoint", {
      jobId: job.id,
      ...(job.tenant_id === null ? {} : { tenantId: job.tenant_id }),
      state: "recorded",
    });
  }

  #matches(
    database: r<TursoDatabase>,
    name: string,
    group: string,
    id?: string,
  ) {
    return (
      database.name === name &&
      database.group === group &&
      (id === undefined || database.id === id)
    );
  }

  async #inherit(
    job: r<Job>,
    tenantId: string,
    name: string,
    progress: r<ProvisionTenantProgress>,
    inspected: r<Awaited<ReturnType<TursoPlatform["inspect"]>>>,
    signal: AbortSignal,
  ) {
    if (
      this.#provisioning.kind === "file" ||
      progress.createDispatched === true
    )
      return progress;
    const prior = await this.#tenants.priorProgress(tenantId, job.id);
    if (prior === undefined) return progress;
    const receipt = ProvisionTenantProgress.assert(JSON.parse(prior));
    // A dispatch-only receipt names the same deterministic, per-tenant reservation.
    if (
      receipt.createDispatched !== true ||
      name !== `t-${tenantId.replaceAll("-", "")}` ||
      (inspected.kind === "found" &&
        !this.#matches(inspected.database, name, this.#provisioning.group)) ||
      (receipt.database !== undefined &&
        (!this.#matches(receipt.database, name, this.#provisioning.group) ||
          (inspected.kind === "found" &&
            inspected.database.id !== receipt.database.id)))
    )
      return progress;
    const inherited: r<ProvisionTenantProgress> =
      receipt.database === undefined
        ? { createDispatched: true }
        : {
            createDispatched: true,
            database: receipt.database,
            ...(receipt.schemaVersion === undefined ||
            inspected.kind !== "found"
              ? {}
              : { schemaVersion: receipt.schemaVersion }),
          };
    await this.#record(job, inherited, signal);
    return inherited;
  }

  async #database(
    job: r<Job>,
    tenantId: string,
    name: string,
    progress: r<ProvisionTenantProgress>,
    signal: AbortSignal,
  ) {
    if (this.#provisioning.kind === "file")
      return { kind: "ready" as const, progress };
    const { platform, group } = this.#provisioning;
    let inspected = await platform.inspect(name, signal);
    progress = await this.#inherit(
      job,
      tenantId,
      name,
      progress,
      inspected,
      signal,
    );
    if (progress.database !== undefined) {
      if (
        !this.#matches(progress.database, name, group) ||
        (inspected.kind === "found" &&
          !this.#matches(inspected.database, name, group, progress.database.id))
      )
        return { kind: "collision" as const };
      if (inspected.kind === "missing")
        throw new AppError("tenant_database_missing", {});
      return { kind: "ready" as const, progress };
    }
    // Without an external identity, a schema receipt cannot certify this hosted database.
    progress =
      progress.createDispatched === true ? { createDispatched: true } : {};
    if (inspected.kind === "found" && progress.createDispatched !== true)
      return { kind: "collision" as const };
    if (inspected.kind === "missing") {
      progress = { ...progress, createDispatched: true };
      await this.#record(job, progress, signal);
      const created = await platform.create(name, signal);
      inspected =
        created.kind === "created"
          ? { kind: "found", database: created.database }
          : await platform.inspect(name, signal);
    }
    if (inspected.kind === "missing")
      throw new AppError("tenant_database_missing", {});
    const database: r<TursoDatabase> = inspected.database;
    if (!this.#matches(database, name, group))
      return { kind: "collision" as const };
    progress = { ...progress, database };
    await this.#record(
      job,
      progress,
      signal,
      this.#tenants.routingEffects(tenantId, database),
    );
    return { kind: "ready" as const, progress };
  }

  readonly run: ControlHandler = async (job, signal) => {
    const { tenantId } = ProvisionTenantPayload.assert(JSON.parse(job.payload));
    const tenant = await this.#tenants.read(tenantId);
    if (tenant === undefined) throw new AppError("tenant_missing", {});
    let progress: r<ProvisionTenantProgress> = ProvisionTenantProgress.assert(
      JSON.parse(job.progress),
    );
    const database = await this.#database(
      job,
      tenantId,
      tenant.db_name,
      progress,
      signal,
    );
    if (database.kind === "collision") {
      this.#logger.warn("tenant.provision_collision", {
        jobId: job.id,
        tenantId,
        code: "resource_collision",
      });
      return { kind: "failed", errorCode: "resource_collision" };
    }
    progress = database.progress;
    let schemaVersion = progress.schemaVersion;
    if (schemaVersion === undefined || schemaVersion < this.#targetVersion) {
      const receipt = await this.#migrate(
        tenantId,
        this.#targetVersion,
        signal,
      );
      schemaVersion = receipt.schemaVersion;
      progress = { ...progress, schemaVersion: receipt.schemaVersion };
      await this.#record(job, progress, signal);
    }
    this.#logger.info("tenant.provision", {
      jobId: job.id,
      tenantId,
      schemaVersion,
      state: "migrated",
    });
    return {
      kind: "complete",
      resultSummary: { tenantId, committedCount: 1 },
      effects: this.#tenants.readyEffects(
        tenantId,
        tenant.db_name,
        schemaVersion,
        this.#clock.now(),
      ),
    };
  };
}

export function createProvisionTenantHandler(
  tenants: r<ReturnType<typeof createTenantQueries>>,
  migrate: r<ReturnType<typeof createTenantPool>["migrate"]>,
  checkpoint: r<ReturnType<typeof createJobLifecycle>["checkpoint"]>,
  provisioning: r<TenantProvisioning>,
  targetVersion: number,
  logger: r<ReturnType<typeof createLogger>>,
  clock: Clock,
): ControlHandler {
  return new ProvisionTenant(
    tenants,
    migrate,
    checkpoint,
    provisioning,
    targetVersion,
    logger,
    clock,
  ).run;
}
