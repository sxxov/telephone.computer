import { type } from "arktype";
import { parseSetCookieHeader } from "better-auth/cookies/utils";

/** The parts of expo-secure-store the session needs; tests pass a fake. */
export interface SecretStore {
  getItemAsync(key: string): Promise<string | null>;
  setItemAsync(key: string, value: string): Promise<void>;
  deleteItemAsync(key: string): Promise<void>;
}

/** The API session cookies, kept in the platform keychain. */
export interface SessionCookies {
  /** The Cookie header for the next request; empty when signed out. */
  header(): Promise<string>;
  /** Applies a response's Set-Cookie header. */
  update(setCookie: string): Promise<void>;
  clear(): Promise<void>;
}

const StoredCookies = type({
  "[string]": { value: "string", expiresAt: "number | null" },
});
type StoredCookies = typeof StoredCookies.infer;

function unexpired(
  cookies: r<StoredCookies>,
  now: number,
): [string, StoredCookies[string]][] {
  return Object.entries(cookies).filter(
    ([, cookie]: r<[string, StoredCookies[string]]>) =>
      cookie.expiresAt === null || cookie.expiresAt > now,
  );
}

/**
 * Cookies for one API origin. The store holds only what the API set, so a
 * session never travels to another origin.
 */
export function createSessionCookies(
  store: r<SecretStore>,
  origin: string,
  now: r<() => number>,
): SessionCookies {
  const key = `telephone-computer_session_${new URL(origin).host.replace(/[^A-Za-z0-9._-]/g, "_")}`;

  async function read(): Promise<StoredCookies> {
    const text = await store.getItemAsync(key);
    if (text === null) return {};
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch (error) {
      // A record that is not JSON is unreadable; treat it as signed out.
      if (error instanceof SyntaxError) return {};
      throw error;
    }
    const cookies = StoredCookies(parsed);
    return cookies instanceof type.errors ? {} : cookies;
  }

  return {
    header: async () =>
      unexpired(await read(), now())
        .map(
          ([name, cookie]: r<[string, StoredCookies[string]]>) =>
            `${name}=${cookie.value}`,
        )
        .join("; "),
    update: async (setCookie: string) => {
      const time = now();
      const cookies = new Map(unexpired(await read(), time));
      for (const [name, attributes] of parseSetCookieHeader(setCookie)) {
        const maxAge = attributes["max-age"];
        const expiresAt =
          maxAge !== undefined
            ? time + maxAge * 1000
            : (attributes.expires?.getTime() ?? null);
        if (expiresAt !== null && !(expiresAt > time)) cookies.delete(name);
        else cookies.set(name, { value: attributes.value, expiresAt });
      }
      if (cookies.size === 0) await store.deleteItemAsync(key);
      else
        await store.setItemAsync(
          key,
          JSON.stringify(Object.fromEntries(cookies)),
        );
    },
    clear: () => store.deleteItemAsync(key),
  };
}
