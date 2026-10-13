import { NATIVE_PAGE_MAX } from "@common/contracts/limits";
import type {
  ReadTimelineResponse,
  TimelineEvent,
} from "@common/contracts/native/read-model";
import { CHANGE_READS_MAX } from "../limits";
import { enqueue, settle, type ReadModelCache } from "./cache";
import type { TimelinePage, TimelinePages } from "./queries";
import {
  readModelKeys,
  type NativeBridge,
  type ReadConnection,
} from "./read-model";

/*
 * How the read model changes a timeline (M1, `localmatrix` and `readmodel`):
 * - a new message is a new ordinary row with a new, highest observation
 *   sequence, so it always lands above every loaded message;
 * - an edit is a new revision row, which the timeline folds into the row it
 *   edits, and a removal sets that row's `removed` in place.
 * So rows below any sequence never come or go; only their content changes.
 * A change re-reads the newest messages down to the newest loaded one, and
 * marks the older loaded pages stale: each is read again, by its own
 * `beforeSeq`, when it is next on screen.
 */

/** Orders decimal observation sequences without parsing them. */
function compare(left: string, right: string): number {
  if (left.length !== right.length) return left.length - right.length;
  return left < right ? -1 : left > right ? 1 : 0;
}

async function readDown(
  bridge: NativeBridge,
  connection: r<ReadConnection>,
  chatKey: string,
  from: string | null,
  until: string | null,
): Promise<ReadTimelineResponse[]> {
  const pages: ReadTimelineResponse[] = [];
  let before = from;
  while (pages.length < CHANGE_READS_MAX) {
    const page = await bridge.readTimeline({
      network: connection.network,
      connectionId: connection.connectionId,
      generation: connection.generation,
      chatKey,
      limit: NATIVE_PAGE_MAX,
      ...(before === null ? {} : { beforeSeq: before }),
    });
    pages.push(page);
    const oldest = page.events.at(-1)?.sequence;
    if (
      page.nextBeforeSeq === null ||
      oldest === undefined ||
      until === null ||
      compare(oldest, until) <= 0
    )
      break;
    before = page.nextBeforeSeq;
  }
  return pages;
}

/**
 * The freshly read newest pages, then the loaded rows below them, marked
 * stale. Without an overlap (more new messages than a change may read), the
 * fresh pages replace the cache and older pages are read again on scroll.
 */
function mergeTimelineHead(
  old: r<TimelinePages>,
  fresh: readonly r<ReadTimelineResponse>[],
): r<TimelinePages> {
  const pages: r<TimelinePage>[] = fresh.map(
    (page: r<ReadTimelineResponse>) => ({ ...page, stale: false }),
  );
  const pageParams: (string | null)[] = [
    null,
    ...fresh
      .slice(0, -1)
      .map((page: r<ReadTimelineResponse>) => page.nextBeforeSeq),
  ];
  const last = fresh.at(-1);
  const bottom = last?.events.at(-1)?.sequence;
  const newest = old.pages[0]?.events[0]?.sequence;
  if (
    last === undefined ||
    last.nextBeforeSeq === null ||
    bottom === undefined ||
    newest === undefined ||
    compare(bottom, newest) > 0
  )
    return { pages, pageParams };
  old.pages.forEach((page: r<TimelinePage>, index: number) => {
    const below = page.events.filter(
      (event: r<TimelineEvent>) => compare(event.sequence, bottom) < 0,
    );
    if (below.length === 0) return;
    pages.push({ ...page, events: below, stale: true });
    pageParams.push(
      below.length === page.events.length
        ? (old.pageParams[index] ?? bottom)
        : bottom,
    );
  });
  return { pages, pageParams };
}

/** Replaces one loaded page's rows if the page is still where it was read. */
function replaceTimelinePage(
  old: r<TimelinePages>,
  pageParam: string | null,
  rows: readonly r<TimelineEvent>[],
): r<TimelinePages> {
  const index = old.pageParams.indexOf(pageParam);
  const page = old.pages[index];
  const first = page?.events[0]?.sequence;
  const last = page?.events.at(-1)?.sequence;
  if (page === undefined || first === undefined || last === undefined)
    return old;
  const events = rows.filter(
    (event: r<TimelineEvent>) =>
      compare(event.sequence, last) >= 0 && compare(event.sequence, first) <= 0,
  );
  if (events.length !== page.events.length) return old;
  const pages = [...old.pages];
  pages[index] = { ...page, events, stale: false };
  return { ...old, pages };
}

function pageParamOf(param: unknown): string | null {
  return typeof param === "string" ? param : null;
}

/** The params of stale pages that overlap the rows on screen. */
export function staleOnScreen(
  data: r<{ pages: readonly TimelinePage[]; pageParams: readonly unknown[] }>,
  newest: string,
  oldest: string,
): (string | null)[] {
  return data.pages.flatMap((page: r<TimelinePage>, index: number) => {
    const first = page.events[0]?.sequence;
    const last = page.events.at(-1)?.sequence;
    return page.stale &&
      first !== undefined &&
      last !== undefined &&
      compare(first, oldest) >= 0 &&
      compare(last, newest) <= 0
      ? [pageParamOf(data.pageParams[index])]
      : [];
  });
}

function laneOf(connection: r<ReadConnection>, chatKey: string) {
  return JSON.stringify(readModelKeys.timeline(connection, chatKey));
}

async function guarded(
  cache: ReadModelCache,
  queryKey: readonly unknown[],
  work: () => Promise<void>,
): Promise<void> {
  try {
    await work();
  } catch (error) {
    // The cache stays as it was, marked for a full read when a screen next
    // opens it; the failure itself is reported.
    await cache.invalidateQueries({
      queryKey,
      exact: true,
      refetchType: "none",
    });
    throw new Error("Native timeline refresh failed", { cause: error });
  }
}

/** Brings a cached timeline up to date after a change. */
export function refreshTimeline(
  cache: ReadModelCache,
  bridge: NativeBridge,
  connection: r<ReadConnection>,
  chatKey: string,
): Promise<void> {
  const queryKey = readModelKeys.timeline(connection, chatKey);
  return enqueue(cache, laneOf(connection, chatKey), "head", [], () =>
    guarded(cache, queryKey, async () => {
      const data = cache.getQueryData(queryKey) as r<TimelinePages> | undefined;
      if (data === undefined) return;
      const newest = data.pages[0]?.events[0]?.sequence ?? null;
      const fresh = await readDown(bridge, connection, chatKey, null, newest);
      await settle(cache, queryKey);
      cache.setQueryData(queryKey, (old: unknown) =>
        old === undefined
          ? old
          : mergeTimelineHead(old as r<TimelinePages>, fresh),
      );
    }),
  );
}

/** Reads one stale page again by its own `beforeSeq`. */
export function revalidateTimelinePage(
  cache: ReadModelCache,
  bridge: NativeBridge,
  connection: r<ReadConnection>,
  chatKey: string,
  pageParam: string | null,
): Promise<void> {
  const queryKey = readModelKeys.timeline(connection, chatKey);
  const job = `page:${pageParam ?? ""}`;
  return enqueue(cache, laneOf(connection, chatKey), job, [], () =>
    guarded(cache, queryKey, async () => {
      const data = cache.getQueryData(queryKey) as r<TimelinePages> | undefined;
      const page = data?.pages[data.pageParams.indexOf(pageParam)];
      const oldest = page?.events.at(-1)?.sequence;
      if (page?.stale !== true || oldest === undefined) return;
      const fresh = await readDown(
        bridge,
        connection,
        chatKey,
        pageParam,
        oldest,
      );
      const rows = fresh.flatMap(
        (read: r<ReadTimelineResponse>) => read.events,
      );
      await settle(cache, queryKey);
      cache.setQueryData(queryKey, (old: unknown) =>
        old === undefined
          ? old
          : replaceTimelinePage(old as r<TimelinePages>, pageParam, rows),
      );
    }),
  );
}
