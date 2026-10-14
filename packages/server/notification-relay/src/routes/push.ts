import type { createLogger } from "@server/common/platform/logger";
import { Hono, type Context } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import type { RelayEnvironment } from "../app";
import type { Deliver, DeliverResult, SourcePush } from "../deliver";
import {
  DEFAULT_PUSH_TTL_SECONDS,
  MAX_PUSH_HEADER_LENGTH,
  MAX_PUSH_TTL_SECONDS,
} from "../limits";
import type { Urgency } from "../sender";

const EndpointToken = /^[A-Za-z0-9_-]{43}$/;
const Ttl = /^\d{1,10}$/;
const urgencies: ReadonlySet<string> = new Set([
  "very-low",
  "low",
  "normal",
  "high",
]);
// RFC 8030 §5.4: at most 32 characters of the URL- and filename-safe base64 alphabet.
const Topic = /^[A-Za-z0-9_-]{1,32}$/;
// Public encryption parameters are printable ASCII.
const HeaderValue = /^[\x20-\x7e]+$/;
const status = {
  forwarded: 201,
  duplicate: 201,
  unknown_endpoint: 404,
  revoked: 410,
  destination_invalid: 410,
  in_flight: 503,
  failed: 503,
} satisfies Record<DeliverResult["kind"], ContentfulStatusCode>;

function encryptionHeader(headers: r<Headers>, name: string) {
  const value = headers.get(name) ?? undefined;
  if (value === undefined) return { ok: true as const, value };
  return value.length <= MAX_PUSH_HEADER_LENGTH && HeaderValue.test(value)
    ? { ok: true as const, value }
    : { ok: false as const };
}

function delivery(headers: r<Headers>) {
  const ttl = headers.get("ttl");
  const urgency = headers.get("urgency") ?? "normal";
  const topic = headers.get("topic") ?? undefined;
  if (
    (ttl !== null && !Ttl.test(ttl)) ||
    !urgencies.has(urgency) ||
    (topic !== undefined && !Topic.test(topic))
  )
    return undefined;
  return {
    ttlSeconds: Math.min(
      ttl === null ? DEFAULT_PUSH_TTL_SECONDS : Number(ttl),
      MAX_PUSH_TTL_SECONDS,
    ),
    urgency: urgency as Urgency,
    ...(topic === undefined ? {} : { topic }),
  };
}

/** The push as RFC 8030 and RFC 8291 (or the legacy aesgcm draft) describe it, or undefined when malformed. */
function sourcePush(
  headers: r<Headers>,
  payload: r<ArrayBuffer>,
): SourcePush | undefined {
  const options = delivery(headers);
  const encoding = headers.get("content-encoding")?.toLowerCase();
  const cryptoKey = encryptionHeader(headers, "crypto-key");
  const encryption = encryptionHeader(headers, "encryption");
  if (options === undefined || !cryptoKey.ok || !encryption.ok)
    return undefined;
  const bytes = payload.byteLength;
  if (bytes === 0)
    return encoding === undefined
      ? { ...options, body: "", bodyBytes: 0 }
      : undefined;
  if (encoding === "aesgcm") {
    if (cryptoKey.value === undefined || encryption.value === undefined)
      return undefined;
    return {
      ...options,
      encoding,
      cryptoKey: cryptoKey.value,
      encryption: encryption.value,
      body: Buffer.from(payload).toString("base64url"),
      bodyBytes: bytes,
    };
  }
  if (encoding !== "aes128gcm") return undefined;
  return {
    ...options,
    encoding,
    body: Buffer.from(payload).toString("base64url"),
    bodyBytes: bytes,
  };
}

function respond(
  context: Context<RelayEnvironment>,
  result: r<DeliverResult>,
  ttlSeconds: number,
): Response {
  if (result.kind === "forwarded" || result.kind === "duplicate")
    // RFC 8030 §5: 201 with the push message's location and the TTL used.
    return context.body(null, 201, {
      Location: `/push/messages/${result.deliveryId}`,
      TTL: String(ttlSeconds),
    });
  if (result.kind === "in_flight" || result.kind === "failed")
    context.header("Retry-After", String(result.retryAfterSeconds));
  return context.json({ kind: result.kind }, status[result.kind]);
}

/**
 * The web push endpoint a source posts to, one per registration (whatsmeow
 * WebPushConfig.Endpoint). The ciphertext lives in this request only.
 */
export function createPushRoutes(
  deliver: r<Deliver>,
  logger: r<ReturnType<typeof createLogger>>,
) {
  const routes = new Hono<RelayEnvironment>();
  routes.post("/:token", async (context) => {
    const token = context.req.param("token");
    if (!EndpointToken.test(token))
      return context.json({ kind: "unknown_endpoint" }, 404);
    const push = sourcePush(
      context.req.raw.headers,
      await context.req.arrayBuffer(),
    );
    if (push === undefined) {
      logger.info("push.invalid", { requestId: context.get("requestId") });
      return context.json({ kind: "invalid_request" }, 400);
    }
    const result = await deliver(token, push, context.req.raw.signal);
    return respond(context, result, push.ttlSeconds);
  });
  return routes;
}
