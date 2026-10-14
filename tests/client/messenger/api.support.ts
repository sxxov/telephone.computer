import {
  createApiClient,
  type ApiFetch,
} from "../../../packages/client/messenger/src/api/client";
import { createSessionCookies } from "../../../packages/client/messenger/src/auth/session";

export const ORIGIN = "https://api.example.test";

export type Sent = { url: string; method: string; body: string | undefined };

/** The app's API client over a scripted server; `sent` records each request. */
export function scriptedClient(
  answer: (url: URL, sent: readonly Sent[]) => Response | Promise<Response>,
) {
  const sent: Sent[] = [];
  const items = new Map<string, string>();
  const client = createApiClient({
    origin: ORIGIN,
    appVersion: "1.2.3",
    cookies: createSessionCookies(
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
    ),
    fetch: async (url: string, init: r<Parameters<ApiFetch>[1]>) => {
      sent.push({ url, method: init.method, body: init.body });
      return answer(new URL(url), sent);
    },
    onEvent: () => undefined,
  });
  return { client, sent };
}
