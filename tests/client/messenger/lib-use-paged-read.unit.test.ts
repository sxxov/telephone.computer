import { afterEach, expect, mock, test } from "bun:test";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { mount, type Mounted } from "./ui.support";
import { queryHarness, until, type Observer } from "./query.support";

// The hook is run in the rig the UI tests use (its effects run on `flush`), over the real TanStack Query:
// the stand-in `useInfiniteQuery` mounts a real observer and hands back its current result.
const anchor = fileURLToPath(
  new URL(
    "../../../packages/client/messenger/src/lib/query/usePagedRead.ts",
    import.meta.url,
  ),
);
const tanstackPath = realpathSync(
  Bun.resolveSync("@tanstack/react-query", anchor),
);
const real = (await import(tanstackPath)) as Record<string, unknown>;
const harness = queryHarness();
const observers = new Map<string, Observer>();
await mock.module(tanstackPath, () => ({
  ...real,
  useQueryClient: () => harness.client(),
  useInfiniteQuery: (options: r<{ queryKey: readonly unknown[] }>) => {
    const key = JSON.stringify(options.queryKey);
    let observer = observers.get(key);
    if (observer === undefined) {
      observer = harness.mount(options);
      observers.set(key, observer);
    }
    return observer.getCurrentResult();
  },
}));
const { usePagedRead } =
  (await import("../../../packages/client/messenger/src/lib/query/usePagedRead")) as typeof import("../../../packages/client/messenger/src/lib/query/usePagedRead");

type Page = { epoch: number; items: readonly number[]; next: number | null };
type Read = ReturnType<typeof usePagedRead<Page, number, number>>;

afterEach(() => {
  observers.clear();
  harness.reset();
});

/** A list of `count` pages of two numbers each; a page that `fail` names fails once. */
function world(count: number, fail: { page: number | null } = { page: null }) {
  const calls: number[] = [];
  const state = { epoch: 1 };
  const options = (extra: r<Record<string, unknown>> = {}) => ({
    queryKey: ["list", count],
    queryFn: async ({ pageParam }: r<{ pageParam: number }>): Promise<Page> => {
      calls.push(pageParam);
      if (fail.page === pageParam) {
        fail.page = null;
        throw new Error("could not read");
      }
      return {
        epoch: state.epoch,
        items: [pageParam * 2, pageParam * 2 + 1],
        next: pageParam + 1 < count ? pageParam + 1 : null,
      };
    },
    initialPageParam: 0,
    getNextPageParam: (last: r<Page>) => last.next,
    ...extra,
  });
  return { calls, state, options };
}

let latest: Read | undefined;
function Probe(props: r<Record<string, unknown>>) {
  latest = usePagedRead(props.options as never, props.spec as never);
  return null;
}
const read = (): Read => {
  if (latest === undefined) throw new Error("not rendered");
  return latest;
};

/** Until the read has nothing in flight, whether it succeeded or failed. */
const settle = (key: readonly unknown[]) =>
  until(
    observers.get(JSON.stringify(key)) as Observer,
    (result) => !result.isFetching,
  );

/** Renders and runs effects again for as long as the read changes, as React would. */
async function drive(
  mounted: Mounted,
  props: r<Record<string, unknown>>,
  key: readonly unknown[],
  rounds = 20,
) {
  for (let round = 0; round < rounds; round++) {
    mounted.flush();
    await new Promise((resolve) => setTimeout(resolve, 5));
    await settle(key);
    mounted.update(props);
  }
  mounted.flush();
}

const pickItems = (page: r<Page>) => page.items;

test("a read is pending until its first page is in, then ready with its rows, and empty when it has none", async () => {
  const one = world(2);
  const props = { options: one.options(), spec: { pick: pickItems } };
  const mounted = mount(Probe, props);
  expect(read().state).toBe("pending");
  expect(read().items).toEqual([]);
  await settle(["list", 2]);
  mounted.update(props);
  expect(read()).toMatchObject({
    state: "ready",
    items: [0, 1],
    hasMore: true,
    loadingMore: false,
    failed: false,
  });
  const none = mount(Probe, {
    options: world(1).options({ queryKey: ["none"] }),
    spec: { pick: () => [] },
  });
  await settle(["none"]);
  none.update({
    options: world(1).options({ queryKey: ["none"] }),
    spec: { pick: () => [] },
  });
  expect(read().state).toBe("empty");
});

test("loadMore reads one page at a time and does nothing while one is coming or when the last is in", async () => {
  const w = world(2);
  const props = { options: w.options(), spec: { pick: pickItems } };
  const mounted = mount(Probe, props);
  await settle(["list", 2]);
  mounted.update(props);
  read().loadMore();
  // The next render shows the page coming, so a second ask is not made.
  mounted.update(props);
  expect(read().loadingMore).toBe(true);
  read().loadMore();
  await settle(["list", 2]);
  mounted.update(props);
  expect(w.calls).toEqual([0, 1]);
  expect(read()).toMatchObject({ items: [0, 1, 2, 3], hasMore: false });
  read().loadMore();
  await new Promise((resolve) => setTimeout(resolve, 5));
  expect(w.calls).toEqual([0, 1]);
});

test("a drain of all pages reads on as each arrives, with no one asking", async () => {
  const w = world(4);
  const props = {
    options: w.options(),
    spec: { pick: pickItems, drain: "all" },
  };
  const mounted = mount(Probe, props);
  await drive(mounted, props, ["list", 4]);
  expect(w.calls).toEqual([0, 1, 2, 3]);
  expect(read().items).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
  expect(read().hasMore).toBe(false);
});

test("a drain until a count, or until a test of the rows holds, stops reading once it does", async () => {
  const counted = world(5);
  const byCount = {
    options: counted.options(),
    spec: { pick: pickItems, drain: { until: 3 } },
  };
  const first = mount(Probe, byCount);
  await drive(first, byCount, ["list", 5]);
  // Two rows a page: one page is two rows, two pages are four, which is past three.
  expect(counted.calls).toEqual([0, 1]);
  expect(read().hasMore).toBe(true);
  observers.clear();
  harness.reset();
  const found = world(5);
  const byTest = {
    options: found.options(),
    spec: {
      pick: pickItems,
      drain: { until: (rows: readonly number[]) => rows.includes(5) },
    },
  };
  const second = mount(Probe, byTest);
  await drive(second, byTest, ["list", 5]);
  expect(found.calls).toEqual([0, 1, 2]);
  expect(read().items).toContain(5);
});

test("a failed later page keeps the rows in hand, stops a drain, and retry asks for that page alone", async () => {
  const w = world(3, { page: 1 });
  const props = {
    options: w.options(),
    spec: { pick: pickItems, drain: "all" },
  };
  const mounted = mount(Probe, props);
  await drive(mounted, props, ["list", 3], 6);
  // The drain read the first page, met the failure on the second and did not go on or ask again.
  expect(w.calls).toEqual([0, 1]);
  expect(read()).toMatchObject({
    state: "ready",
    failed: true,
    items: [0, 1],
  });
  expect(read().error).toBeInstanceOf(Error);
  read().retry();
  await drive(mounted, props, ["list", 3]);
  // Page 0 was not read again: the page that failed was.
  expect(w.calls).toEqual([0, 1, 1, 2]);
  expect(read()).toMatchObject({ failed: false, items: [0, 1, 2, 3, 4, 5] });
});

test("a read whose first page fails is failed, and retry reads it again from the start", async () => {
  const w = world(2, { page: 0 });
  const props = { options: w.options(), spec: { pick: pickItems } };
  const mounted = mount(Probe, props);
  await settle(["list", 2]);
  await new Promise((resolve) => setTimeout(resolve, 5));
  mounted.update(props);
  expect(read()).toMatchObject({ state: "failed", failed: true, items: [] });
  read().retry();
  // Asked again, it stays a failed read until it answers: its group does not grow placeholders back under the row that
  // has just said it could not read.
  mounted.update(props);
  expect(read()).toMatchObject({
    state: "failed",
    failed: true,
    retrying: true,
    items: [],
  });
  // The reason it failed with is held too, so the footer that words it stays.
  expect(read().error?.message).toBe("could not read");
  await new Promise((resolve) => setTimeout(resolve, 20));
  mounted.update(props);
  expect(read()).toMatchObject({
    state: "ready",
    failed: false,
    retrying: false,
    items: [0, 1],
  });
  expect(read().error).toBeNull();
});

test("pages of two access epochs start the read again from its first page, and no more pages are offered meanwhile", async () => {
  const w = world(3);
  const props = {
    options: w.options(),
    spec: {
      pick: pickItems,
      resetOn: (pages: readonly Page[]) =>
        pages.some((page) => page.epoch !== pages[0]?.epoch),
    },
  };
  const mounted = mount(Probe, props);
  await settle(["list", 3]);
  mounted.update(props);
  expect(read().items).toEqual([0, 1]);
  // Access changes before the second page is read: its page is of the new epoch.
  w.state.epoch = 2;
  read().loadMore();
  await settle(["list", 3]);
  mounted.update(props);
  expect(read().hasMore).toBe(false);
  mounted.flush();
  await new Promise((resolve) => setTimeout(resolve, 20));
  await settle(["list", 3]);
  mounted.update(props);
  // The read began again: its first page, at the new epoch, and a way on.
  expect(w.calls.slice(-1)).toEqual([0]);
  expect(read().items).toEqual([0, 1]);
  expect(read().hasMore).toBe(true);
});
