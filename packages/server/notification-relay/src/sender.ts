import type { PushData, PushDestination } from "@common/contracts/http/push";

/** RFC 8030 §5.3 urgency, which picks the platform priority. */
export type Urgency = "very-low" | "low" | "normal" | "high";
export type Platform = PushDestination["platform"];

/** One source push for one destination: the opaque payload and a payload-free fallback. */
export type ForwardRequest = {
  destination: PushDestination;
  /** The source's ciphertext as the device receives it. */
  data: PushData;
  /** Sent instead when `data` does not fit the platform's payload bound. */
  wake: PushData;
  ttlSeconds: number;
  urgency: Urgency;
  /** RFC 8030 §5.4 topic, passed on as the platform's collapse key. */
  topic?: string;
};

export type SendOutcome =
  | { kind: "sent"; wake: boolean }
  /** APNs or FCM says the token no longer reaches a device. */
  | { kind: "destination_invalid"; code: string }
  /** The platform refused or failed this push; the source should retry. */
  | { kind: "failed"; code: string; status: number; retryAfterMs?: number };

export interface PushSender {
  send(request: r<ForwardRequest>, signal: AbortSignal): Promise<SendOutcome>;
  /**
   * Sends the payload-free feed doorbell (M4d) at normal priority. A platform
   * without one leaves it out: APNs only shows alerts until the iOS doorbell
   * (M4c), so it gets none.
   */
  ring?(
    destination: r<PushDestination>,
    signal: AbortSignal,
  ): Promise<SendOutcome>;
  close(): Promise<void>;
}

export type Senders = Partial<Record<Platform, PushSender>>;

/** One JWT segment: base64url of the JSON value. */
export function jwtSegment(value: unknown): string {
  return Buffer.from(JSON.stringify(value)).toString("base64url");
}

/** A Retry-After value in milliseconds: delay seconds or an HTTP date. */
export function retryAfterMs(
  header: string | null | undefined,
  now: number,
): number | undefined {
  if (header === null || header === undefined) return undefined;
  if (/^\d{1,9}$/.test(header)) return Number(header) * 1000;
  const date = Date.parse(header);
  return Number.isFinite(date) ? Math.max(0, date - now) : undefined;
}

/** The value logged as an outcome code: a platform's documented reason, or `unknown`. */
export function knownCode(
  value: unknown,
  known: r<ReadonlySet<string>>,
): string {
  return typeof value === "string" && known.has(value) ? value : "unknown";
}
