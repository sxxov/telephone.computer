import type { CredentialContext, Verdict } from "./types";

// The free, read-only calls that show a credential works. Each sends the credential only to its own service, in a
// request header, and reads nothing but the status: no list, name or body is printed.

const TIMEOUT_MS = 10_000;

/** The status of a GET, or undefined when the service could not be reached (offline, a timeout). */
export async function statusOf(
  context: r<CredentialContext>,
  url: string,
  headers: r<Record<string, string>>,
): Promise<number | undefined> {
  try {
    const response = await context.http(url, {
      method: "GET",
      headers: { ...headers },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    await response.body?.cancel();
    return response.status;
  } catch (error) {
    if (
      error instanceof TypeError ||
      (error instanceof DOMException &&
        ["TimeoutError", "AbortError"].includes(error.name))
    )
      return undefined;
    throw error;
  }
}

/**
 * A verdict from a status: the statuses that prove the credential works (`ok`), the ones that prove it does not
 * (`wrong`, with what that status means), and anything else as unknown.
 */
export function verdictOf(
  status: number | undefined,
  ok: readonly number[],
  wrong: r<Record<number, string>>,
): Verdict {
  if (status === undefined)
    return { kind: "unknown", reason: "the service could not be reached" };
  if (ok.includes(status)) return { kind: "ok" };
  const reason = wrong[status];
  if (reason !== undefined) return { kind: "wrong", reason };
  return { kind: "unknown", reason: `the service answered ${status}` };
}
