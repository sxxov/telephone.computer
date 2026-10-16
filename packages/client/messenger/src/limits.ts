// A chat list page is about two screens of rows. A change re-reads the top at
// NATIVE_PAGE_MAX, which leaves room above the next page for chats that moved up.
export const CHAT_PAGE = 50;
// One change event costs at most this many native reads per list or timeline;
// past it, the cached list is cut back to what was read and the rest is read
// again on scroll.
export const CHANGE_READS_MAX = 3;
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
// The Search sheet's All scope shows a few results of each kind, then a View all row that opens that scope.
export const SEARCH_ALL_MESSAGES = 3;
export const SEARCH_ALL_MEMORIES = 2;
// The memory API searches one chat per request and embeds the query for each, so a search of every chat reads the
// memories of this many of the most recently active chats (and says so) instead of one request per chat.
export const SEARCH_MEMORY_CHATS_MAX = 12;
// Oldest first needs every match, but the native search reads newest first by page: it reads on to this many
// matches (20 native pages of 50 and no further) and sorts those, so a query that matches everything stays bounded.
export const SEARCH_SORTED_ROWS_MAX = 1_000;
// Recent searches kept for the session, and how many show before View all recent searches.
export const RECENT_SEARCHES_MAX = 10;
export const RECENT_SEARCHES_SHOWN = 3;
// A cited message's text is cut to this many characters for its one-line quote on the Sources sheet.
export const SOURCE_SNIPPET_MAX = 160;
// Finding the messages a memory cites reads a chat's timeline back one native page at a time until all are found.
// A timeline holds a chat's whole history, so the read stops after this many pages (10,000 messages) and says
// which sources it did not reach; it never calls a message deleted unless it read the whole chat.
export const SOURCE_LOOKUP_PAGES_MAX = 100;
// Which Space a chat is in is read from each Space's chat selection, a page of listed chats at a time (Select All
// needs one page). A Space shares a person's chats by hand, so a couple of pages cover a real one; past this
// many pages the chats not reached show no Space name rather than a wrong one.
export const SPACE_SELECTION_PAGES_MAX = 20;
// Bubbles of one sender stack into a run when they are sent within this long of each other, as chat apps do;
// a longer pause starts a new run with its own sender name and avatar.
export const BUBBLE_STACK_GAP_MS = 5 * 60_000;
// The memories of the messages on screen are read for whole blocks of this many local sequence numbers
// around them (about two screens), so scrolling inside a block asks once and the request keys repeat.
export const MEMORY_WINDOW_SEQUENCES = 40;
// The step 3 list suggests this many people from the newest chats: enough to
// pick from on one screen, with the invite link and an address for anyone else.
export const SUGGESTED_CONTACTS_MAX = 8;
// Only the newest chats are looked at to find those people: the profiles of
// their last senders are read for just these, not for every chat on the phone.
export const SUGGESTED_CHATS_SCANNED = 30;
// The long-press menu lists at most this many of a message's memories in its "Memories" group, each a row of its
// own text; the rest are behind "View all message memories…", so the menu stays shorter than the screen.
export const MENU_MEMORIES_SHOWN = 3;
