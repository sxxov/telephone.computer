// Page group data without limiting group membership or the number of chats.
export const GROUP_PAGE_DEFAULT = 50;
export const GROUP_PAGE_MAX = 100;
// Preserve the existing paid-group name bound while accepting nonblank names.
export const GROUP_NAME_MAX_LENGTH = 120;
// Keep invitation recipients within the existing durable authentication-email bound.
export const GROUP_INVITATION_EMAIL_MAX_LENGTH = 254;
// Alternative replies generated together for one target in one group (C104); 3 is the planner's default.
export const SUGGESTION_OPTIONS = 3;
// One native read returns at most one screen-sized page of rows; callers page with the cursor.
export const NATIVE_PAGE_MAX = 100;
// Profiles are resolved for the senders of one page at a time.
export const NATIVE_PROFILE_REFS_MAX = 100;
// Unread messages are counted per chat only up to this bound; the list shows it as "99+".
export const NATIVE_UNREAD_COUNT_MAX = 100;
// One change event names at most this many chats; the runtime sends the rest in the next event.
export const NATIVE_CHANGE_CHAT_KEYS_MAX = 256;
// Native cursors are opaque and short enough to keep in a query key.
export const NATIVE_CURSOR_MAX_LENGTH = 512;
// A native request carries at most one page of refs, far below this bound.
export const NATIVE_REQUEST_MAX_BYTES = 262_144;

// Job stream frames and device context calls (P2-02, target §12).
// One device frame carries at most 1 MiB, the legacy upload batch bound, so no single frame holds a window open long.
export const MAX_FRAME_BYTES = 1024 * 1024;
// One events frame carries at most 100 source message events, the legacy upload batch count.
export const MAX_FRAME_EVENTS = 100;
// A window names at most 1,024 participants and self ids, WhatsApp's group member cap.
export const MAX_WINDOW_PARTICIPANTS = 1024;
// One context call carries one bounded query; 16 KiB covers the largest legacy query with its scope.
export const MAX_CONTEXT_CALL_BYTES = 16 * 1024;
// One context result stays small enough to hand to the model whole: 16 rows of message text plus metadata.
export const MAX_CONTEXT_RESULT_BYTES = 80 * 1024;
// A device answers a context call within five seconds, or the model is told the call timed out.
export const MAX_CONTEXT_CALL_MS = 5000;

// Better Auth's default password bounds, which the API keeps (P1-03).
export const AUTH_PASSWORD_MIN_LENGTH = 8;
export const AUTH_PASSWORD_MAX_LENGTH = 128;
// A sign-up display name fits on one line, like a group name.
export const AUTH_NAME_MAX_LENGTH = 120;
// Callback and reset links name an app route, far below this bound.
export const AUTH_LINK_MAX_LENGTH = 2048;
