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
 * - the timeline is in the order the messages were sent: by time, then by
 *   observation sequence (C150). A new message is a new row that usually
 *   lands above every loaded one, but a message the source told late, or
 *   history that arrived after newer messages, lands at its own time, which
 *   may be among the loaded rows;
 * - an edit is a new revision row, which the timeline folds into the row it
 *   edits, and a removal sets that row's `removed` in place.
 * A change re-reads the newest messages down to the newest loaded one, and
 * marks the older loaded pages stale: each is read again, by its own cursor,
 * when it is next on screen, and takes the rows it now holds between its
 * boundaries, a late message among them.
 */

/** Orders two sequences without parsing them: decimal strings of any length. */
function compareSequence(left: string, right: string): number {
  if (left.length !== right.length) return left.length - right.length;
  return left < right ? -1 : left > right ? 1 : 0;
}

/** Orders two messages as the timeline does: by time sent, then by observation sequence. */
function compare(left: r<TimelineEvent>, right: r<TimelineEvent>): number {
  const difference = Date.parse(left.sentAt) - Date.parse(right.sentAt);
  return difference !== 0 && !Number.isNaN(difference)
    ? difference
    : compareSequence(left.sequence, right.sequence);
}

async function readDown(
  bridge: NativeBridge,
  connection: r<ReadConnection>,
  chatKey: string,
  from: string | null,
  until: r<TimelineEvent> | null,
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
      ...(before === null ? {} : { before }),
    });
    pages.push(page);
    const oldest = page.events.at(-1);
    if (
      page.nextBefore === null ||
      oldest === undefined ||
      until === null ||
      compare(oldest, until) <= 0
    )
      break;
    before = page.nextBefore;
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
      .map((page: r<ReadTimelineResponse>) => page.nextBefore),
  ];
  const last = fresh.at(-1);
  const bottom = last?.events.at(-1);
  const newest = old.pages[0]?.events[0];
  if (
    last === undefined ||
    last.nextBefore === null ||
    bottom === undefined ||
    newest === undefined ||
    compare(bottom, newest) > 0
  )
    return { pages, pageParams };
  old.pages.forEach((page: r<TimelinePage>, index: number) => {
    const below = page.events.filter(
      (event: r<TimelineEvent>) => compare(event, bottom) < 0,
    );
    if (below.length === 0) return;
    pages.push({ ...page, events: below, stale: true });
    // The cursor after the fresh rows is the newest cut page's: the fresh page's own `nextBefore`.
    pageParams.push(
      below.length === page.events.length
        ? (old.pageParams[index] ?? last.nextBefore)
        : last.nextBefore,
    );
  });
  return { pages, pageParams };
}

/**
 * Replaces one loaded page's rows with the rows it now holds between its
 * boundaries, if it is still where it was read: its newest row is below the
 * page above's oldest (it was cut there), and its oldest is where it was. A
 * message that landed between them (a late one, at its time) is in the page.
 */
function replaceTimelinePage(
  old: r<TimelinePages>,
  pageParam: string | null,
  rows: readonly r<TimelineEvent>[],
): r<TimelinePages> {
  const index = old.pageParams.indexOf(pageParam);
  const page = old.pages[index];
  const last = page?.events.at(-1);
  if (page === undefined || last === undefined) return old;
  const above = old.pages[index - 1]?.events.at(-1);
  const events = rows.filter(
    (event: r<TimelineEvent>) =>
      compare(event, last) >= 0 &&
      (above === undefined || compare(event, above) < 0),
  );
  const intact = [page.events[0], last].every(
    (edge: r<TimelineEvent> | undefined) =>
      edge !== undefined &&
      events.some(
        (event: r<TimelineEvent>) => event.sequence === edge.sequence,
      ),
  );
  if (!intact) return old;
  const pages = [...old.pages];
  pages[index] = { ...page, events, stale: false };
  return { ...old, pages };
}

function pageParamOf(param: unknown): string | null {
  return typeof param === "string" ? param : null;
}

/** The loaded message with this sequence, if there is one. */
function loaded(
  data: r<{ pages: readonly TimelinePage[] }>,
  sequence: string,
): r<TimelineEvent> | undefined {
  for (const page of data.pages)
    for (const event of page.events)
      if (event.sequence === sequence) return event;
  return undefined;
}

/** The params of stale pages that overlap the rows on screen, named by the sequences of the newest and oldest. */
export function staleOnScreen(
  data: r<{ pages: readonly TimelinePage[]; pageParams: readonly unknown[] }>,
  newest: string,
  oldest: string,
): (string | null)[] {
  const top = loaded(data, newest);
  const bottom = loaded(data, oldest);
  if (top === undefined || bottom === undefined) return [];
  return data.pages.flatMap((page: r<TimelinePage>, index: number) => {
    const first = page.events[0];
    const last = page.events.at(-1);
    return page.stale &&
      first !== undefined &&
      last !== undefined &&
      compare(first, bottom) >= 0 &&
      compare(last, top) <= 0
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
      const newest = data.pages[0]?.events[0] ?? null;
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

/** Reads one stale page again by its own cursor. */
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
      const oldest = page?.events.at(-1);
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
