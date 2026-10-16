// Source pushes (RFC 8030, RFC 8291).
// A push service must accept payloads of at least 4,096 bytes (RFC 8030 §7.2), and sources keep within that;
// a larger body is refused with 413 rather than buffered.
export const MAX_SOURCE_PUSH_BYTES = 4096;
// The legacy aesgcm encoding's Crypto-Key and Encryption values carry a P-256 key and a salt in about 150
// characters; 512 also fits a VAPID key alongside. A longer value is refused.
export const MAX_PUSH_HEADER_LENGTH = 512;
// A source that sends no TTL gets a day, so a phone that is offline for a while still hears about the message.
export const DEFAULT_PUSH_TTL_SECONDS = 86_400;
// FCM keeps a message at most 28 days; APNs gets the same bound, so both platforms expire a push alike.
export const MAX_PUSH_TTL_SECONDS = 28 * 86_400;

// Registrations.
// One registration request carries a network and one device token; 4 KiB bounds it with room to spare.
export const REGISTRATION_BODY_BYTES = 4096;
// Endpoint and manage tokens carry 256 random bits; only their digests are stored.
export const REGISTRATION_TOKEN_BYTES = 32;
// A device the API revoked stays remembered this long, so a push capability minted before the revocation (the
// API's last 10 minutes) cannot register it again; a day is far beyond any capability.
export const REVOKED_DEVICE_RETENTION_MS = 24 * 60 * 60_000;
// Each revocation purges at most this many expired remembered devices, oldest first.
export const REVOKED_DEVICE_PURGE_LIMIT = 100;

// De-duplication: content-free delivery records per destination (notifications.md).
// A source retries an unanswered push within minutes; 15 minutes catches those retries, and the device's own
// message-id check absorbs a later duplicate.
export const DELIVERY_DEDUPE_WINDOW_MS = 15 * 60_000;
// A burst of more pushes than this to one destination inside the window keeps only the newest records, so one
// destination's records stay bounded however busy its source is.
export const DELIVERIES_PER_DESTINATION = 128;
// Each claim purges this many expired records, oldest first, so the table stays bounded by the window's pushes.
export const DELIVERY_PURGE_LIMIT = 100;
// One forward: an OAuth exchange and a send, PLATFORM_REQUEST_TIMEOUT_MS each, with room to spare.
export const FORWARD_DEADLINE_MS = 25_000;
// A claim not marked sent after this long belongs to a request that died (a crash, kill -9); a retry takes it
// over. It exceeds a forward and the write that records it (FORWARD_DEADLINE_MS + STORE_WRITE_DEADLINE_MS).
export const STALE_CLAIM_MS = 60_000;
// A repeat of a push that is still being forwarded asks the source to come back shortly.
export const IN_FLIGHT_RETRY_AFTER_SECONDS = 5;
// APNs or FCM refused or failed without a Retry-After; the source retries the push after this.
export const FAILED_RETRY_AFTER_SECONDS = 30;

// Doorbells (M4d, C120).
// A doorbell wakes a device to read its change feed. One FCM cannot deliver within an hour is stale: the device
// reads the feed at its next start, and the sync service rechecks parked chats hourly. FCM drops it after this.
export const DOORBELL_TTL_SECONDS = 3600;
// Registrations one doorbell reads for a user: devices times source networks, with room to spare. Registrations
// past it get no doorbell; they are read at the next start like any missed one.
export const DOORBELL_REGISTRATION_LIMIT = 100;

// Platforms.
// APNs accepts at most 4 KiB of payload for a remote notification; a larger forward becomes a wake-up.
export const APNS_PAYLOAD_BYTES = 4096;
// FCM accepts at most 4 KiB of data in a message; a larger forward becomes a wake-up.
export const FCM_DATA_BYTES = 4096;
// APNs refuses provider tokens older than an hour and refreshes more often than every 20 minutes.
export const APNS_TOKEN_REFRESH_MS = 50 * 60_000;
// An FCM access token is renewed this long before Google's expiry, so no send carries one that lapses in flight.
export const FCM_TOKEN_RENEW_BEFORE_MS = 5 * 60_000;
// Google accepts service-account assertions valid for at most an hour.
export const FCM_ASSERTION_TTL_SECONDS = 3600;
// One request to APNs, FCM or Google's token endpoint; the source's push waits on it.
export const PLATFORM_REQUEST_TIMEOUT_MS = 10_000;
// APNs and FCM answer with small JSON; a larger body is cut off unread.
export const PLATFORM_RESPONSE_BYTES = 64 * 1024;

// Registration database.
// Local writers wait this long for another writer before failing busy.
export const REGISTRATION_DB_BUSY_TIMEOUT_MS = 5000;
// One remote libSQL request; a stalled one fails the push or registration instead of holding it.
export const REGISTRATION_DB_REQUEST_TIMEOUT_MS = 5000;
// One write with its busy retries; a write after a forward gets its own deadline, so a source that hangs up
// mid-forward still has the outcome recorded.
export const STORE_WRITE_DEADLINE_MS = 10_000;

// HTTP.
// /ready answers within this, so a stalled database read marks the replica not ready.
export const READINESS_TIMEOUT_MS = 2000;
// Request duration buckets: registration and push requests take milliseconds to a platform round trip.
export const HTTP_DURATION_BUCKETS_SECONDS: readonly number[] = [
  0.005, 0.025, 0.1, 0.25, 0.5, 1, 2.5, 5, 10,
];
