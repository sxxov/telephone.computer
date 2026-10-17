import { expect, test } from "bun:test";
import { JobSettlements } from "@server/api/schedulers/job-settlements";

test("a completion wakes the waiters of that kind and tenant on this replica, and no others", async () => {
  const settlements = new JobSettlements();
  const stop = new AbortController();
  const mine = settlements.completion(
    "provision_tenant",
    "tenant-a",
    stop.signal,
  );
  const other = settlements.completion(
    "provision_tenant",
    "tenant-b",
    stop.signal,
  );
  const kind = settlements.completion("apply_outbox", "tenant-a", stop.signal);
  settlements.completed("provision_tenant", "tenant-a");
  expect(await mine).toBe(true);
  stop.abort();
  expect(await other).toBe(false);
  expect(await kind).toBe(false);
});

test("a wait that ends at its budget, or whose caller left, resolves false and stops listening", async () => {
  const settlements = new JobSettlements();
  expect(
    await settlements.completion(
      "provision_tenant",
      "tenant-a",
      AbortSignal.timeout(20),
    ),
  ).toBe(false);
  expect(
    await settlements.completion(
      "provision_tenant",
      "tenant-a",
      AbortSignal.abort(),
    ),
  ).toBe(false);
  // A completion nobody waits for is dropped, and a later wait is not woken by it.
  settlements.completed("provision_tenant", "tenant-a");
  settlements.completed("provision_tenant", null);
  const later = AbortSignal.timeout(20);
  expect(
    await settlements.completion("provision_tenant", "tenant-a", later),
  ).toBe(false);
});

test("one completion wakes every waiter of the tenant once", async () => {
  const settlements = new JobSettlements();
  const stop = new AbortController();
  const waiters = [1, 2, 3].map(() =>
    settlements.completion("provision_tenant", "tenant-a", stop.signal),
  );
  settlements.completed("provision_tenant", "tenant-a");
  expect(await Promise.all(waiters)).toEqual([true, true, true]);
});
