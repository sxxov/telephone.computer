import { NATIVE_PAGE_MAX, SPACE_READY_WAIT_MS } from "@common/contracts/limits";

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
// The memories of the messages on screen are read when rows scroll into view and kept this long: scrolling back
// and forth reads them once, and a memory a new extraction adds appears when the chat is next read.
export const MEMORY_SOURCES_STALE_MS = 30_000;
// The Search sheet's All scope shows a few results of each kind, then a View all row that opens that scope.
export const SEARCH_ALL_MESSAGES = 3;
export const SEARCH_ALL_MEMORIES = 2;
// Oldest first needs every match, but the native search reads newest first by page: it reads on to this many
// matches (20 native pages of 50 and no further) and sorts those, so a query that matches everything stays bounded.
export const SEARCH_SORTED_ROWS_MAX = 1_000;
// Which Space a chat is in is read from each Space's chat selection, a page of listed chats at a time (Select All
// needs one page). A Space shares a person's chats by hand, so a couple of pages cover a real one; past this
// many pages the chats not reached show no Space name rather than a wrong one.
export const SPACE_SELECTION_PAGES_MAX = 20;
// A Space with chosen chats adds up its own chats' share of the reading from the import coverage the phone keeps per
// chat, read a page at a time. A page is the most a native read returns (NATIVE_PAGE_MAX chats, about 15 KB), so a
// thousand chats cost ten short reads and the cursor carries on to the end: no chat is left out of the share.
export const CHAT_COVERAGE_PAGE = NATIVE_PAGE_MAX;
// Creating a Space gives up waiting after this long, with the reason on screen and a retry that carries on from where
// it stopped (C131). The create request may itself wait SPACE_READY_WAIT_MS for the Space's database; the 30 s on top
// cover registering the chosen chats and the icon, invitation and link calls, each a round trip well under a second.
export const SPACE_CREATION_BUDGET_MS = SPACE_READY_WAIT_MS + 30_000;
// Recent searches kept for each scope (every chat, or one chat), and how many show before View all recent searches.
export const RECENT_SEARCHES_MAX = 10;
export const RECENT_SEARCHES_SHOWN = 3;
// A cited message's text is cut to this many characters for its one-line quote on the Sources sheet.
export const SOURCE_SNIPPET_MAX = 160;
// Bubbles of one sender stack into a run when they are sent within this long of each other, as chat apps do;
// a longer pause starts a new run with its own sender name and avatar.
export const BUBBLE_STACK_GAP_MS = 5 * 60_000;
// The memories of the messages on screen are read for whole blocks of this many local sequence numbers
// around them (about two screens), so scrolling inside a block asks once and the request keys repeat.
export const MEMORY_WINDOW_SEQUENCES = 40;
// The messages a chat's replies quote are read by reference, once per loaded set of replies: at most this many ids in one
// read (the read model takes one native page of ids, NATIVE_PAGE_MAX = 100). A set over it keeps the newest replies'
// targets; the rest draw the "earlier message" quote as they did before.
export const QUOTED_READ_MAX = 100;
// The long-press menu lists at most this many of a message's memories in its "Memories" group, each a row of its
// own text; the rest are behind "View all message memories…", so the menu stays shorter than the screen.
export const MENU_MEMORIES_SHOWN = 3;
// A gallery page is three rows of a three-column grid of photos, or about two screens of file and link rows; the
// shelf reads the next page when the person scrolls to the end (M14). The settings screen's strip of photos reads
// only the first few.
export const GALLERY_PAGE = 60;
export const GALLERY_STRIP = 4;
// A page of starred messages is about two screens of rows; the settings row asks for one only, to count them.
export const STARRED_PAGE = 30;
export const STARRED_COUNT_PAGE = 1;
// The members of a group show this many rows on the settings screen before "View all" opens the rest (ui.md 3.5).
export const MEMBERS_SHOWN = 6;
// Every API request ends after this long: React Native's fetch waits forever on a stalled connection, which left
// sign-in and Space creation spinning with their buttons off. It is longer than the slowest honest answer (a sign-in
// verifies the provider's token; Space creation waits a few seconds for the Space to be provisioned), and short enough
// that a stalled request shows its error and offers a retry within half a minute.
export const API_REQUEST_TIMEOUT_MS = 30_000;
// Settings' Devices group reads the account's devices with a shorter budget and one retry, so a server that does not answer
// ends in "Could not read devices" with Try again in about ten seconds (5 s, a pause, 5 s) and never leaves its rows
// shimmering for the client's 30 s times three retries (C146: shimmer is never an end state). A first estimate: the list is one small page.
export const DEVICES_READ_MS = 5_000;
export const DEVICES_RETRY_MS = 500;
// WhatsApp pairing (C131). The Go side (go/mobile/pairing_limits.go) gives each step its own budget and reports
// "WhatsApp did not answer" itself; these bound the native call that should have reported it, so a native layer that
// went quiet still ends the wait. Each is Go's budget for the step plus ten seconds for it to answer first.
// Opening the connector and starting the attempt are local calls: a few seconds, twenty at the outside.
export const PAIRING_START_BUDGET_MS = 20_000;
// Go's 15 s to create the login and reach "needs a number", plus 10 s.
export const PAIRING_PREPARE_BUDGET_MS = 25_000;
// Go's 45 s to connect to WhatsApp and get the code (the library itself allows up to 60 s), plus 10 s.
export const PAIRING_CODE_REQUEST_BUDGET_MS = 55_000;
// A suggestion read is one API request, so it ends by itself after API_REQUEST_TIMEOUT_MS; the slot stops saying
// "Reading suggestions…" a little sooner, because a person waits on one line of text, not a spinner, and the read that
// is still on its way replaces the message whenever it does answer.
export const SUGGESTION_READ_BUDGET_MS = 20_000;
// "Preparing suggestions…" waits for a job on a worker that may have to start cold, and for the model's reply: tens of
// seconds on a normal day. Past a minute and a half the person is told and can ask again.
export const SUGGESTION_PREPARE_BUDGET_MS = 90_000;
// A message that "has not been read yet" is read again when the sync service reports progress, but at most this often:
// a history import reports many times a minute, and one read per report would only repeat itself.
export const SUGGESTION_REFRESH_MIN_MS = 5_000;
// The first page of the chat list is one native read from the phone's own database: milliseconds when it works. Past
// this the list says it is slow and offers a retry instead of showing nothing.
export const CHATS_READ_BUDGET_MS = 15_000;
// The same stuck wait is reported to Sentry at most this often, so a screen of suggestion slots or a sign-in that is
// tapped again reports a stall once, not once per tap or per slot.
export const STUCK_REPORT_GAP_MS = 60_000;
// A native form draws a view for every row it is given, so a list of thousands
// of chats or members is drawn this many rows at first and this many more with
// each page: iOS asks for the next page as the last row scrolls into view, and
// Android, whose list reports no scrolling to the app, from a "Show more" row.
// It is a drawing window, not a limit: every row can be reached.
export const ROWS_PER_PAGE = 100;
// A native list row has no line limit, so a long message in one (the starred messages, the links shelf) would fill the
// screen; a row shows this many characters of it, about five lines at the default text size. The conversation has the
// whole message.
export const ROW_PREVIEW_CHARS = 280;

// The Instagram and Messenger sign-in window finishes this long after the page reaches the signed-in address, not
// at once: the page sets its last cookies while that address loads, and the platform's cookie store takes a moment
// to hold them. A finish that came too early only shows the "not signed in yet" notice, and Done is always there;
// the value is a first estimate to measure on a device (NU-13).
export const SIGN_IN_SETTLE_MS = 800;
// The reply sheet's Ask field asks for a reply once the person stops typing for this long (C137): a pause between
// words while typing on a phone is about 300 to 500 ms, so 600 ms waits out those and sends when the person stops to
// read or think. Each ask starts a model job that costs seconds and money, so the pause leans longer than a search
// box's 300 ms; a newer ask cancels the one before, so at most one is ever waited on.
export const ASK_PAUSE_MS = 600;
// Reply sheet gestures (C137). A drag of the sheet down, or a scroll of the timeline behind it, this far shrinks the
// sheet back into its strip and the inline suggestions: the owner's "~300px". A quick flick shrinks it sooner, as a
// platform sheet does: faster than this, in points per second, once it has moved the distance below.
export const SHEET_COLLAPSE_DRAG = 300;
export const SHEET_FLICK_SPEED = 1000;
export const SHEET_FLICK_MIN = 48;
// Swipe to reply (C137): a message follows the finger to the right, held back past this distance, and a release
// beyond it starts the reply, with a haptic as it crosses, as WhatsApp does. The bubble never travels further than
// the second distance.
export const SWIPE_REPLY_AT = 64;
export const SWIPE_REPLY_MAX = 96;
// The account, its Spaces, the phone's linked accounts and each account's source status change by an event that
// invalidates their queries (a sign-in or out, a link or unlink, a sync status change, a Space edit) or by a return to
// the foreground (focus refetches what is stale). Within this a screen that mounts reads the cache instead of asking
// again: opening a conversation refetched all of them behind Chats, which then drew 3 more times (UL-73). A first
// estimate; an event invalidates sooner.
export const ACCOUNT_STALE_MS = 30_000;
// The splash stays up until the first route has been shown (and the icon font is loaded), so the root never shows a bare
// window between the splash and the first page (OWN-6, T13: 0.7 s of white or black on a cold open). Past this it hides
// anyway: a route that never shows must not leave the splash up for good. A first estimate to measure on a device.
export const SPLASH_FIRST_ROUTE_WAIT_MS = 4_000;
// The iOS splash fades out over the first page, already in its place under it, rather than cutting to it (UL-73, the art
// director's hand-off finding): about the length of the system's own cross-fade, short enough to be the app's, long
// enough to be seen as one. A first estimate to judge on a device.
export const SPLASH_FADE_MS = 250;
// A conversation draws its first page the moment it is read, whatever else is still being read: the content arrives on the
// push (OWN-6). The hook that holds a list back for other reads (`useFirstPaint`) waits at most this long for them once
// the page is in; the conversation passes it none today (a cold open's server reads would come under it, with a persisted
// listing for a reopened chat).
export const FIRST_PAINT_BUDGET_MS = 300;
// The list-wide skeleton of a conversation that is not ready when it opens (a cold open: no page of its messages in hand)
// appears this long after the screen opened and not before: the phone's own database answers in about 100 ms on a normal
// open, and a skeleton that came and went in less than that would be a jump of its own (OWN-6, the art director's
// "after 100 ms"). A chat opened again, whose page is in hand, never shows one.
export const CONVERSATION_SKELETON_AFTER_MS = 100;
// Chats reads the first paint of this many of its top chats while it is still (`useOpenAhead`), so a chat tapped after a cold
// start has its page, names and reactions in hand and is drawn on the push (C146). The cold first read of a page took 190 to
// 360 ms on a cold Android JS thread (UL-71 round 3, 6 runs): longer than the 100 ms the push may wait, so it is read
// before the tap. Eight are the rows one Chats screen shows (a tap on the fourth row drew a page-wide skeleton over messages
// the phone had, UL-71-OWN6-part7-1); each costs one page of messages in memory, and they are read one after another.
export const CHAT_OPEN_AHEAD = 8;
// The replyable targets of an opening chat are read ahead with its page (`readChatOpening`, from Chats' read-ahead): this many of
// their pages at most, so the groups of the newest messages are known before the tap and a group never arrives into a drawn list
// (C146). A page of targets is a few hundred short records; a chat with more is read on, a page at a time, by the screen.
export const REPLYABLE_AHEAD_PAGES = 5;
// How long after Chats shows its top chats the reads above start: its own first draws are done by then, and the reads
// (which run on the JS thread when they answer) do not take the first frames from them.
export const CHAT_OPEN_AHEAD_DELAY_MS = 500;
// The composer tells that a send is waiting for the network only once it has waited this long, and keeps telling it until the
// send goes: the phone hands a send to its connector in a few hundred milliseconds (UL-73-SEND-1: the tap to the saved
// record took 0.5 to 0.7 s on the emulator), and a notice for a wait that short is one frame of a card over the timeline.
export const QUEUED_NOTICE_AFTER_MS = 1_000;
// Once told, the notice stays at least this long, however soon the send goes: the loader's own minimum
// (`MOTION_ROLES.loading.loader.minShown`), so a notice that came up is read, never a flash away.
export const QUEUED_NOTICE_MIN_MS = 500;
// The Chats list keeps this many of its top rows on the phone (`useHeldRows`): a screenful (a 6.9 in phone shows 10 chat rows
// at the default text size; two more for the row under the fold), so the first frame of a cold start is real rows whatever
// the length of the list the phone read. Each is about 250 bytes of names, preview and counts, local to this phone.
export const HELD_CHAT_ROWS = 12;
// A held row's preview is cut at this many characters: the row shows one line, and the full text is in the phone's own
// message database, where the read finds it.
export const HELD_PREVIEW_CHARS = 120;

// How many chats' last-read replyable targets a running app keeps for a chat opened again (`useReplyableTargets`): the
// chats a person moves between in a session are a few dozen, and an entry is a few hundred short records, so the newest
// 50 hold every chat a person returns to without the list growing with a long session.
export const KNOWN_CHATS_MAX = 50;

// How long a chat's first pages of messages and its replyable targets stay in the running app after its screen closes
// (TanStack's default is 5 minutes): a person goes back to a chat within the half hour, and the native change events keep
// the cached pages current, so a chat opened again draws its page on the push instead of reading it (OWN-6).
export const CHAT_KEEP_MS = 30 * 60_000;

// How many texts' settled line balance the kit's `Text` keeps (`recall`): a message scrolled back into view, a recycled row or
// a sheet shown again is drawn at its balanced width in its first frame instead of being set twice. An entry is a few short
// line records (about half a kilobyte), and a conversation page is 50 messages, so 2,000 hold the messages of the dozens of
// chats a person moves between in a session (about a megabyte), and the oldest go first.
export const SETTLED_TEXTS_MAX = 2_000;
// The reply sheet, from the long-press menu (C150, W4-SHEET-1, W4-SHEET-3): the panel is laid out at once and its layout is settled once it has
// been still this long. The panel lays out twice in a run, 338 then 470 pt, 90 ms apart (its suggestions arrive after the first layout), so the
// wait is longer than that gap; at the settle the dock's room opens, the list holds the message over the sheet and the sheet rises, all in one
// tick, so each of them writes once. A first estimate; the sheet then rises from the dock's bottom edge on the spatial spring.
export const SHEET_DRAWN_AFTER_MS = 100;
