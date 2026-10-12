import type { Clock } from "@server/common/platform/clock";

// Process-local protection only: buckets and the breaker are caches that a restart
// may drop. They pace calls; they never decide whether work is done (AP-01).

type BucketState = { tokens: number; updatedAt: number };

function refill(bucket: wr<BucketState>, capacity: number, now: number) {
  const elapsed = Math.max(0, now - bucket.updatedAt);
  bucket.tokens = Math.min(
    capacity,
    bucket.tokens + (elapsed * capacity) / 60_000,
  );
  bucket.updatedAt = now;
}

// Wait in ms before `amount` fits; a request larger than the bucket waits for a full bucket.
function waitMs(bucket: r<BucketState>, capacity: number, amount: number) {
  const need = Math.min(amount, capacity);
  return bucket.tokens >= need
    ? 0
    : Math.ceil(((need - bucket.tokens) * 60_000) / capacity);
}

export type RateLimits = {
  globalPerMinute: number;
  tenantPerMinute: number;
  maxTenants: number;
};

export function createRateLimiter(limits: r<RateLimits>, clock: Clock) {
  for (const value of [limits.globalPerMinute, limits.tenantPerMinute])
    if (!Number.isFinite(value) || value <= 0)
      throw new RangeError("Bucket capacity must be positive");
  const global: BucketState = {
    tokens: limits.globalPerMinute,
    updatedAt: clock.now(),
  };
  const tenants = new Map<string, BucketState>();

  function tenantBucket(tenantId: string, now: number): BucketState {
    const existing = tenants.get(tenantId);
    if (existing !== undefined) return existing;
    if (tenants.size >= limits.maxTenants)
      for (const [id, bucket] of tenants) {
        refill(bucket, limits.tenantPerMinute, now);
        if (bucket.tokens >= limits.tenantPerMinute) tenants.delete(id);
      }
    const created = { tokens: limits.tenantPerMinute, updatedAt: now };
    tenants.set(tenantId, created);
    return created;
  }

  return {
    // Takes `amount` from both buckets and returns 0, or takes nothing and returns the wait.
    reserve(tenantId: string, amount: number): number {
      const now = clock.now();
      const tenant = tenantBucket(tenantId, now);
      refill(global, limits.globalPerMinute, now);
      refill(tenant, limits.tenantPerMinute, now);
      const wait = Math.max(
        waitMs(global, limits.globalPerMinute, amount),
        waitMs(tenant, limits.tenantPerMinute, amount),
      );
      if (wait > 0) return wait;
      global.tokens -= Math.min(amount, limits.globalPerMinute);
      tenant.tokens -= Math.min(amount, limits.tenantPerMinute);
      return 0;
    },
    // Returns the unspent reserved cost once actual usage is known.
    refund(tenantId: string, amount: number): void {
      if (!(amount > 0)) return;
      const now = clock.now();
      refill(global, limits.globalPerMinute, now);
      global.tokens = Math.min(limits.globalPerMinute, global.tokens + amount);
      const tenant = tenants.get(tenantId);
      if (tenant === undefined) return;
      refill(tenant, limits.tenantPerMinute, now);
      tenant.tokens = Math.min(limits.tenantPerMinute, tenant.tokens + amount);
    },
  };
}

export type BreakerLimits = { failures: number; openMs: number };

// Opens after `failures` consecutive provider errors. After `openMs` requests pass
// again; one more failure reopens it at once and one success closes it.
export function createBreaker(limits: r<BreakerLimits>, clock: Clock) {
  if (!Number.isSafeInteger(limits.failures) || limits.failures < 1)
    throw new RangeError("Breaker threshold must be a positive integer");
  let failures = 0;
  let openUntil = Number.NEGATIVE_INFINITY;
  return {
    admit: (): boolean => clock.now() >= openUntil,
    success: (): void => {
      failures = 0;
      openUntil = Number.NEGATIVE_INFINITY;
    },
    failure: (): void => {
      failures += 1;
      if (failures >= limits.failures) openUntil = clock.now() + limits.openMs;
    },
  };
}
