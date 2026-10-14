import * as Sentry from "@sentry/react-native";
import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { AppState } from "react-native";
import type { AppApi } from "../../api/app";
import { onStartAndForeground } from "../../api/foreground";
import { localDatabase } from "../../db/local";
import { CHANGE_FEED_PAGE_TIMEOUT_MS } from "../../limits";
import { usePaidAccount } from "../groups/api";
import { selectionHints } from "../sync/resume";
import { applyChange, type FeedChange } from "./apply";
import { ChangeCursors } from "./cursors";
import { ChangeFeed } from "./feed";

const cursors = new ChangeCursors(localDatabase);
const feeds = new Map<string, ChangeFeed>();

/** The process's one reader per API origin and account, so reads never overlap. */
function feedFor(api: AppApi, userId: string, cache: QueryClient): ChangeFeed {
  const key = JSON.stringify([api.origin, userId]);
  const existing = feeds.get(key);
  if (existing !== undefined) return existing;
  const feed = new ChangeFeed({
    client: api.client,
    cursors,
    scope: { origin: api.origin, ownerId: userId },
    pageTimeoutMs: CHANGE_FEED_PAGE_TIMEOUT_MS,
    apply: (change: r<FeedChange>) =>
      applyChange(
        cache,
        { client: api.client, userId, wake: selectionHints.emit },
        change,
      ),
  });
  feeds.set(key, feed);
  return feed;
}

/**
 * Reads the signed-in account's change feed at start and each time the app
 * returns to the foreground (C120), and acts on what changed elsewhere. A
 * read that fails is reported; the next start or foreground reads again.
 */
export function useChangeFeed(): void {
  const paid = usePaidAccount();
  const cache = useQueryClient();
  const api = paid.kind === "ready" ? paid.account.api : null;
  const userId = paid.kind === "ready" ? paid.account.userId : null;
  useEffect(() => {
    if (api === null || userId === null) return;
    const feed = feedFor(api, userId, cache);
    return onStartAndForeground(AppState, () => {
      feed.read().catch((error: unknown) => Sentry.captureException(error));
    });
  }, [api, userId, cache]);
}
