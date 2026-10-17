import {
  createApiClient,
  type ApiEvent,
  type ApiFetch,
} from "../../../packages/client/messenger/src/api/client";
import { createSessionCookies } from "../../../packages/client/messenger/src/auth/session";
import type { Timers } from "../../../packages/client/messenger/src/timers";

export const ORIGIN = "https://api.example.test";

export type Sent = { url: string; method: string; body: string | undefined };

/**
 * The app's API client over a scripted server; `sent` records each request,
 * `events` what the client told the app, and `cookies` is its session.
 */
export function scriptedClient(
  answer: (
    url: URL,
    sent: readonly Sent[],
    signal: AbortSignal | undefined,
  ) => Response | Promise<Response>,
  /** The clock and budget of a request, when a test moves time by hand. */
  timing: r<{ timers: Timers; timeoutMs: number }> | undefined = undefined,
) {
  const sent: Sent[] = [];
  const events: ApiEvent[] = [];
  const items = new Map<string, string>();
  const cookies = createSessionCookies(
    {
      getItemAsync: async (key: string) => items.get(key) ?? null,
      setItemAsync: async (key: string, value: string) => {
        items.set(key, value);
      },
      deleteItemAsync: async (key: string) => {
        items.delete(key);
      },
    },
    ORIGIN,
    () => 0,
  );
  const client = createApiClient({
    origin: ORIGIN,
    appVersion: "1.2.3",
    cookies,
    fetch: async (url: string, init: r<Parameters<ApiFetch>[1]>) => {
      sent.push({ url, method: init.method, body: init.body });
      return answer(new URL(url), sent, init.signal);
    },
    onEvent: (event: r<ApiEvent>) => {
      events.push({ ...event });
    },
    ...(timing === undefined
      ? {}
      : { timers: timing.timers, timeoutMs: timing.timeoutMs }),
  });
  return { client, sent, events, cookies };
}
