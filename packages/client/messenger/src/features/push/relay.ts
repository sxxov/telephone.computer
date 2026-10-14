import {
  InvalidPushRequest,
  PushRegistrationChanged,
  PushRegistrationCreated,
  type CreatePushRegistration,
  type PushDestination,
} from "@common/contracts/http/push";
import { parseResponse } from "@common/contracts/parse-response";
import { ArkErrors } from "arktype";

type RelayRequestInit = {
  method: "POST" | "PUT" | "DELETE";
  headers: Record<string, string>;
  body?: string;
  credentials: "omit";
};
export type RelayFetch = (
  url: string,
  init: r<RelayRequestInit>,
) => Promise<Response>;

/** An answer from the relay the app cannot use; expected outcomes are result kinds. */
class RelayError extends Error {
  readonly status: number;

  constructor(status: number, cause?: unknown) {
    super(`Notification relay answer unusable (${String(status)})`, { cause });
    this.name = "RelayError";
    this.status = status;
  }
}

/**
 * The relay's public origin from config: HTTPS (a Cloudflare quick tunnel for
 * a local run), or plain HTTP on this machine only. Null turns push off.
 */
export function parseRelayOrigin(configured: string | undefined) {
  if (configured === undefined || configured === "") return null;
  const url = new URL(configured);
  const local =
    url.protocol === "http:" &&
    (url.hostname === "localhost" || url.hostname === "127.0.0.1");
  if (
    (url.protocol !== "https:" && !local) ||
    url.username !== "" ||
    url.password !== "" ||
    url.pathname !== "/" ||
    url.search !== "" ||
    url.hash !== ""
  )
    throw new Error("Invalid EXPO_PUBLIC_RELAY_URL");
  return url.origin;
}

// Every relay answer may also be invalid_request (400).
const Created = PushRegistrationCreated.or(InvalidPushRequest);
const Changed = PushRegistrationChanged.or(InvalidPushRequest);

async function payload(response: Response): Promise<unknown> {
  if (response.status >= 500) throw new RelayError(response.status);
  try {
    return JSON.parse(await response.text());
  } catch (error) {
    if (error instanceof SyntaxError)
      throw new RelayError(response.status, error);
    throw error;
  }
}

function unusable(status: number, parsed: unknown): never {
  throw new RelayError(status, parsed);
}

/**
 * The relay's registration API (M4a): create with a push capability from the
 * API; rotate the FCM token or revoke with the registration's manage token.
 */
export function createRelayClient(origin: string, fetch: RelayFetch) {
  const send = (
    method: RelayRequestInit["method"],
    path: string,
    authorization: string,
    body?: unknown,
  ) =>
    fetch(`${origin}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${authorization}`,
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      credentials: "omit",
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  return {
    origin,
    async register(capability: string, input: r<CreatePushRegistration>) {
      const response = await send(
        "POST",
        "/v2/registrations",
        capability,
        input,
      );
      const parsed = parseResponse(Created, await payload(response));
      if (parsed instanceof ArkErrors || parsed.kind === "unsupported")
        return unusable(response.status, parsed);
      return parsed;
    },
    async rotate(
      registrationId: string,
      manageToken: string,
      destination: r<PushDestination>,
    ) {
      const response = await send(
        "PUT",
        `/v2/registrations/${encodeURIComponent(registrationId)}`,
        manageToken,
        { destination },
      );
      const parsed = parseResponse(Changed, await payload(response));
      if (parsed instanceof ArkErrors || parsed.kind === "unsupported")
        return unusable(response.status, parsed);
      return parsed;
    },
    async revoke(registrationId: string, manageToken: string) {
      const response = await send(
        "DELETE",
        `/v2/registrations/${encodeURIComponent(registrationId)}`,
        manageToken,
      );
      const parsed = parseResponse(Changed, await payload(response));
      if (parsed instanceof ArkErrors || parsed.kind === "unsupported")
        return unusable(response.status, parsed);
      return parsed;
    },
  };
}
export type RelayClient = ReturnType<typeof createRelayClient>;
