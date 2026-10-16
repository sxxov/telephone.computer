// A chat list page is about two screens of rows. A change re-reads the top at
// NATIVE_PAGE_MAX, which leaves room above the next page for chats that moved up.
export const CHAT_PAGE = 50;
// One change event costs at most this many native reads per list or timeline;
// past it, the cached list is cut back to what was read and the rest is read
// again on scroll.
export const CHANGE_READS_MAX = 3;
// A local filter's members are read this many to a statement. A person adds
// each chat by hand, so one or two pages cover a real filter.
export const LOCAL_FILTER_MEMBER_PAGE = 500;
// A search reads on by itself until about one screen of results is found, so a
// page cut short by its bounded native read never leaves the screen empty;
// past that, scrolling reads more.
export const SEARCH_SCREEN_ROWS = 20;
// A target's suggestion read is kept this long before a slot shown again reads
// it anew: scrolling back and forth reads it once, and a target whose job
// failed asks for a new job at most once a minute unless the person retries.
export const SUGGESTION_STALE_MS = 60_000;
// One change feed page is a single read on the API; one still unanswered after
// 15 s is stalled (React Native's fetch on Android waits forever), so the read
// stops and the next start, return to the foreground or push reads again.
export const CHANGE_FEED_PAGE_TIMEOUT_MS = 15_000;
// Large text (Dynamic Type, Android font scale) grows running text up to this
// multiple of its size, which keeps a long line readable without breaking the
// screen's layout (C127).
export const FONT_SCALE_MAX = 2;
// Text in a fixed-size box (tabs, badges, buttons) stops growing sooner so the
// box still holds it.
export const FONT_SCALE_MAX_COMPACT = 1.35;
// A bottom sheet covers at most this share of the window; the rest of its
// content scrolls inside it (C127).
export const SHEET_MAX_HEIGHT_RATIO = 0.55;
// The memories of the messages on screen are read when rows scroll into view and kept this long: scrolling back
// and forth reads them once, and a memory a new extraction adds appears when the chat is next read.
export const MEMORY_SOURCES_STALE_MS = 30_000;
// A clear runs in batches on the server; the app asks how far it got this often until it ends, a few seconds
// being as quickly as a person looks for the memories to disappear.
export const CLEAR_STATUS_POLL_MS = 2_000;
