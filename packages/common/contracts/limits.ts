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
