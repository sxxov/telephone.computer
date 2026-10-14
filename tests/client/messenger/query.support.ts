import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { ReadModelCache } from "../../../packages/client/messenger/src/native/cache";

// The TanStack Query the screens' hooks run on. The package is the app's
// dependency, not the test's, so its types are declared here.
export type Result = {
  status: "pending" | "success" | "error";
  data?: { pages: unknown[]; pageParams: unknown[] };
  isFetching: boolean;
  hasNextPage: boolean;
};
export type Observer = {
  subscribe(listener: (result: r<Result>) => void): () => void;
  getCurrentResult(): Result;
  fetchNextPage(): Promise<Result>;
};
/** A plain query's observer, as a screen's useQuery mounts it. */
export type Watcher = {
  getCurrentResult(): { status: Result["status"]; data?: unknown };
};
export type TestQueryClient = ReadModelCache & {
  clear(): void;
  fetchQuery(options: unknown): Promise<unknown>;
};
type FocusManager = {
  setEventListener(
    setup: (setFocused: (focused?: boolean) => void) => () => void,
  ): void;
  isFocused(): boolean;
};
type ReactQuery = {
  QueryClient: new (config: unknown) => TestQueryClient;
  InfiniteQueryObserver: new (
    client: TestQueryClient,
    options: unknown,
  ) => Observer;
  QueryObserver: new (
    client: TestQueryClient,
    options: unknown,
  ) => Watcher & Pick<Observer, "subscribe">;
  focusManager: FocusManager;
};
const tanstack = (await import(
  realpathSync(
    Bun.resolveSync(
      "@tanstack/react-query",
      fileURLToPath(
        new URL(
          "../../../packages/client/messenger/src/api/query.ts",
          import.meta.url,
        ),
      ),
    ),
  )
)) as ReactQuery;

/** TanStack's one focus manager, which the app points at AppState. */
export const focusManager = tanstack.focusManager;

/** A query client per test, with observers mounted the way screens mount them. */
export function queryHarness() {
  const mounted: (() => void)[] = [];
  const create = () =>
    new tanstack.QueryClient({ defaultOptions: { queries: { retry: false } } });
  let client = create();
  return {
    client: () => client,
    mount(options: unknown): Observer {
      const observer = new tanstack.InfiniteQueryObserver(client, options);
      mounted.push(observer.subscribe(() => undefined));
      return observer;
    },
    watch(options: unknown): Watcher {
      const observer = new tanstack.QueryObserver(client, options);
      mounted.push(observer.subscribe(() => undefined));
      return observer;
    },
    reset(): void {
      for (const unmount of mounted.splice(0)) unmount();
      client.clear();
      client = create();
    },
  };
}

export function until(
  observer: Observer,
  done: (result: r<Result>) => boolean,
): Promise<r<Result>> {
  return new Promise((resolve) => {
    const current = observer.getCurrentResult();
    if (done(current)) return resolve(current);
    const stop = observer.subscribe((result: r<Result>) => {
      if (!done(result)) return;
      stop();
      resolve(result);
    });
  });
}

export const idle = (result: r<Result>) =>
  result.status === "success" && !result.isFetching;

/** Reads every remaining page, as scrolling to the end would. */
export async function readAll(observer: Observer): Promise<void> {
  await until(observer, idle);
  while (observer.getCurrentResult().hasNextPage)
    await observer.fetchNextPage();
}
