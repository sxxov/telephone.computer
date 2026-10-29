// Page group data without limiting group membership or the number of chats.
export const GROUP_PAGE_DEFAULT = 50;
export const GROUP_PAGE_MAX = 100;
// One page of memories is about two screens of memory rows; callers page on with the cursor, so no chat is capped.
export const MEMORY_PAGE_DEFAULT = 50;
export const MEMORY_PAGE_MAX = 100;
// A memory search is the words a person types into one line, as in message search (C105).
export const MEMORY_SEARCH_QUERY_MAX_LENGTH = 256;
// A search ranks the best this many memories across a person's chats and Spaces, and pages through them: each
// member's tenant returns its top `offset + limit`, so the work of one page stays bounded however many memories
// exist, and the owner search's approximate index returns about 200 neighbours at most (target section 6.2).
export const MEMORY_SEARCH_DEPTH_MAX = 200;
// One page of the change feed (C120). Coalescing keeps one entry per group aspect or device, so a user in
// about 150 paid groups fits one default page; entries carry ids only, so the largest page is a few tens of KiB.
export const CHANGE_PAGE_DEFAULT = 500;
export const CHANGE_PAGE_MAX = 1000;
// One page of a user's devices: a person has a few phones, so one page lists them all, and the cursor pages on
// without capping how many installations an account has.
export const DEVICE_PAGE_DEFAULT = 50;
export const DEVICE_PAGE_MAX = 100;
// A phone's model as its maker names it ("Pixel 8 Pro", "iPhone 17 Pro Max") is far shorter; this keeps one device row small.
export const DEVICE_MODEL_MAX_LENGTH = 64;
// A device's setup summary (C131) is stored with its row, one entry per network, and each network's entry is
// written at most this often: a first run changes a fact every few seconds at most, so ten seconds keeps the
// operator view within one history progress tick and bounds a connection to six one-row writes a minute. The
// bound is per network because a phone has a sync service for each network and they must not contend. The sync
// service coalesces its sends to this interval and an earlier write answers `too_soon`, so the newest summary is
// never dropped, only sent later.
export const SETUP_SUMMARY_MIN_INTERVAL_MS = 10_000;
// Preserve the existing paid-group name bound while accepting nonblank names.
export const GROUP_NAME_MAX_LENGTH = 120;
// A new Space's first request names at most this many chats, which the app registered first; a longer pick sends the
// rest one by one through the assignment route, so no pick is refused. Each key travels twice in one statement (the
// check that the chats are known, and the insert), so 500 keeps it far below SQLite's variable limit and the body near 35 KiB.
export const GROUP_CREATE_CHATS_MAX = 500;
// `POST /v2/groups` waits this long for the tenant database it enqueued on its own replica, so a Space whose database
// is made within it is answered active (C131). Creating a Turso database and applying the schema takes a few seconds;
// past this the answer is `provisioning` and the change feed brings the Space active, so a slow platform costs a
// request this long, never a failure.
export const SPACE_READY_WAIT_MS = 8_000;
// Keep invitation recipients within the existing durable authentication-email bound.
export const GROUP_INVITATION_EMAIL_MAX_LENGTH = 254;
// One invite request names at most this many addresses (C137: a new Space's invites go out together when it is
// made). The largest store plan has 100 seats (C134), so a full list fits one request; a longer one is sent in more
// requests, never refused. Each address is three variables in one statement, far below SQLite's variable limit.
export const GROUP_INVITE_BATCH_MAX = 100;
// Alternative replies generated together for one target in one group (C104); 3 is the planner's default.
export const SUGGESTION_OPTIONS = 3;
// One native read returns at most one screen-sized page of rows; callers page with the cursor.
export const NATIVE_PAGE_MAX = 100;
// One chat registration carries at most one native page of chats (NATIVE_PAGE_MAX); callers send a request per page.
export const CHAT_REGISTRATION_MAX = 100;
// Profiles are resolved for the senders of one page at a time.
export const NATIVE_PROFILE_REFS_MAX = 100;
// Unread messages are counted per chat only up to this bound; the list shows it as "99+".
export const NATIVE_UNREAD_COUNT_MAX = 100;
// One change event names at most this many chats; the runtime sends the rest in the next event.
export const NATIVE_CHANGE_CHAT_KEYS_MAX = 256;
// Native cursors are opaque and short enough to keep in a query key.
export const NATIVE_CURSOR_MAX_LENGTH = 512;
// A native request carries at most one page of refs or one message of at most 32,000 UTF-16
// units, which JSON escaping grows to at most 192,000 bytes; both stay below this bound.
export const NATIVE_REQUEST_MAX_BYTES = 262_144;
// One read of a chat's saved sends; the connector runtime pages its outbox 16 records at a time.
export const NATIVE_SEND_PAGE_MAX = 16;
// One attachment a person sends (M8): the connector reads the file into memory once and the source's conversion
// holds it and its encrypted copy together, so 32 MiB (twice a photo's cap, enough for a short phone video)
// keeps one send near 100 MiB of a phone's memory. A larger file is refused before anything is saved.
export const NATIVE_SEND_ATTACHMENT_MAX_BYTES = 32 * 1024 * 1024;
// One attachment send gives up after two minutes: 32 MiB uploads in about a minute at 4 Mbit/s, a slow
// mobile link. A WhatsApp text send keeps its short 5 s bound in the connector runtime.
export const NATIVE_SEND_ATTACHMENT_TIMEOUT_MS = 120_000;
// A Messenger or Instagram text send (M15) waits for the source to take it: mautrix-meta waits up to 15 s for the
// socket to be ready to send and tries again, so the bound is twice that, past which the outcome is unknown.
export const NATIVE_SEND_META_TEXT_TIMEOUT_MS = 30_000;
// Platform policy (C130, research 2026-10-17T00-49-32 R3 and R7). Sends are human-paced: one at a time, in the order
// the person tapped them. After a send, a send to a different chat waits until this long has passed: reading the next
// chat and typing a reply takes a person longer, while a script fanning one text out to many chats (the pattern
// behind WhatsApp's temporary bans) does not. Sends within one chat are only ordered. The wait is a floor, not a
// schedule: nothing sends on its own.
export const NATIVE_SEND_SPACING_MS = 5_000;
// A send waits at most this long for its turn (queue plus spacing), which is room for several text sends behind a
// 5 s one. Past it the runtime answers "unavailable", the draft stays, and the app delivers it again; a tap is never
// dropped.
export const NATIVE_SEND_QUEUE_WAIT_MS = 30_000;
// After WhatsApp rate-limits an account, its sends wait a minute, then twice as long for each limit hit in a row, to
// at most 15 minutes, each wait cut by up to half at random so devices do not retry in step. A wait that long still
// costs one attempt per 15 minutes at most, and a send that succeeds resets the count.
export const NATIVE_RATE_LIMIT_BACKOFF_BASE_MS = 60_000;
export const NATIVE_RATE_LIMIT_BACKOFF_MAX_MS = 15 * 60_000;
// WhatsApp unlinks a companion device whose primary phone has not been online for about 14 days. Twelve days without
// anything from the source leaves two days to open WhatsApp on the phone (C130).
export const NATIVE_ACCOUNT_QUIET_DAYS = 12;
// A file name, at the longest a phone's file system keeps.
export const NATIVE_FILE_NAME_MAX_LENGTH = 255;
// A linked account's number, handle or name as Settings shows it on one line; a source's own limits are far lower
// (a phone number has at most 15 digits, a handle 30 characters, a name 120).
export const NATIVE_ACCOUNT_TEXT_MAX_LENGTH = 256;
// Media the app shows from the source (M3d): avatars and message photos, read on demand by content handle.
// One read keeps at most 16 MiB, WhatsApp's own cap for a photo, so every photo and avatar fits; a larger file
// is a video or document the app does not show inline, and reads as too large (plan064 M3d bounds the size).
export const NATIVE_MEDIA_MAX_BYTES = 16 * 1024 * 1024;
// Two source downloads run at once: a screen of avatars and photos fills a phone's link without holding up
// the sync service's own attachment fetches; further reads wait their turn.
export const NATIVE_MEDIA_READS_MAX = 2;
// The files one connector session keeps for the screens; past this, the least recently read go first. The
// cache is emptied whenever the connector opens.
export const NATIVE_MEDIA_CACHE_MAX_BYTES = 128 * 1024 * 1024;
// One source download gives up after a minute: a 16 MiB photo fits on a slow mobile link; a stalled one reads
// as unavailable and is read again the next time it is on screen.
export const NATIVE_MEDIA_READ_TIMEOUT_MS = 60_000;
// A kept Messenger or Instagram avatar picture younger than this is never swept (M10): bridgev2 saves the picture's
// handle in the ghost or portal row right after the adapter keeps it, so a sweep between the two could remove a
// picture about to be used. Five minutes is far longer than that step, and a picture no row uses after it is garbage.
export const NATIVE_AVATAR_SWEEP_GRACE_MS = 5 * 60_000;
// Unlinking gives the source 15 seconds to log the account out: one request over a mobile link. Past that the phone
// forgets the account anyway, and the person can remove the device in the source's own app.
export const NATIVE_UNLINK_LOGOUT_TIMEOUT_MS = 15_000;
// A whole unlink or erase answers within 30 seconds: the logout, then the connector's drain (5 s) and the removal of
// its database and files. Past it the call fails, and the removal still finishes in the background.
export const NATIVE_UNLINK_TIMEOUT_MS = 30_000;
// A person's one tap on a chat feature (M14): leave a group, react to a message, star one, delete one for
// themselves, ask for an invite link. Each is one request to the source over the account's open connection,
// with the 5 s a WhatsApp text send takes; 15 s, three times that, covers a slow mobile link and the app-state
// sync WhatsApp does after a star or a delete. Past it the call answers "unavailable" and the person taps again.
export const NATIVE_ACTION_TIMEOUT_MS = 15_000;
// The gallery shows a message's first links only (M14): a message with more is a list the person opens in the chat.
export const NATIVE_GALLERY_LINKS_PER_MESSAGE = 5;
// One page of message search results is about two screens of one-line previews.
export const NATIVE_SEARCH_PAGE_MAX = 50;
// A search is the words a person types into one line; longer input is not a query (C105).
export const NATIVE_SEARCH_QUERY_MAX_LENGTH = 256;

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

// A sign-in display name fits on one line, like a group name.
export const AUTH_NAME_MAX_LENGTH = 120;
// A provider's identity token is a signed JWT of well under 4 KiB (Apple and Google carry a few claims);
// 8 KiB leaves room for a longer address or name without admitting an unbounded body.
export const AUTH_ID_TOKEN_MAX_LENGTH = 8192;
// The app draws the nonce from 32 random bytes (43 base64url characters); 16 is the least that is hard to guess,
// and 128 bounds what the server hashes and stores.
export const AUTH_NONCE_MIN_LENGTH = 16;
export const AUTH_NONCE_MAX_LENGTH = 128;
// An account lists each sign-in provider the API accepts (Apple, Google) at most once: two. Raise it with the
// providers.
export const AUTH_PROVIDERS_MAX = 2;

// Worker commits (P2-04, target §5.4): one window's derived results, sent once to the API.
// A window's extraction returns at most 128 memories; 128 × 8 KiB of content stays well inside the 4 MiB commit body.
export const MAX_COMMIT_MEMORIES = 128;
// A window is bounded by the extraction model's context (a few thousand messages); 10,000 identities of about 300 bytes fit the body.
export const MAX_COMMIT_SOURCE_MESSAGES = 10_000;
// Source revisions one commit invalidates: a source change names one revision, with room for a burst of edits.
export const MAX_COMMIT_INVALIDATIONS = 100;
// Targets a window job generates options for; the chat's other targets get theirs on a read miss.
export const MAX_COMMIT_SUGGESTIONS = 100;
// Memories one target's options were generated from: the group search's top-k with headroom.
export const MAX_SUGGESTION_DEPENDENCIES = 100;
// The reply sheet names at most this many of the memories a suggestion was generated from (M14); the rest are counted.
// One memory opens its sources, and a list longer than a few would crowd the sheet.
export const SUGGESTION_SOURCES_SHOWN = 5;
// One option is at most the legacy per-reply cap; longer text is malformed, not a reply.
export const MAX_SUGGESTION_OPTION_LENGTH = 4_000;
// The magic wand revises one reply (P3-07), so a draft and its revision are each at most one option's length (4,000).
export const MAX_REFINE_DRAFT_LENGTH = 4_000;
// A wand instruction is what a person types in a line or two ("warmer, and say I'll be late").
export const MAX_REFINE_INSTRUCTION_LENGTH = 500;
// Messages before a target the model reads with it: the legacy classifier's eight preceding messages. A suggest or
// refine job's device streams at most this many before the target (P3-06, P3-07); a window job takes them from the window.
export const SUGGEST_CONTEXT_MESSAGES = 8;
// One usage entry per LLM task a job calls (target §6.1 lists eight).
export const MAX_COMMIT_USAGE_TASKS = 16;
// One memory vector is at most text-embedding-3-small's full 1,536 floats (8 KiB as base64), so 128 add at
// most 1 MiB to a commit; at the 512 the API indexes (EMBEDDING_DIMS) they add 350 KiB.
export const MAX_EMBEDDING_DIMS = 1536;

// History runs (P2-08, target §4.4): a device-planned sequence of one chat's history windows.
// One run fits a 1 MiB request (about 120 bytes per window); a longer history is planned as several runs.
export const MAX_HISTORY_RUN_WINDOWS = 4096;

// The setup checklist (C131) has nine facts today; sixteen leaves room to add one without a contract change,
// and still bounds one read.
export const SETUP_FACTS_MAX = 16;
// One fact carries a few counts (history: conversations, progress, unavailable, chats, messages); eight bounds one fact's size.
export const SETUP_FACT_COUNTS_MAX = 8;

// Background sync (plan064 M4b): one WorkManager run of the device's sync service drains its queue for at most this
// long, then stops it and gives back its upload locks. WorkManager stops work at ten minutes; eight leaves room to
// open the connector before and to release the locks after.
export const BACKGROUND_SYNC_BUDGET_MS = 8 * 60_000;
// One history job covers at most 64 consecutive windows (target §5.1); its claim names them all.
export const MAX_HISTORY_JOB_WINDOWS = 64;
// A history status page lists at most this many of a chat's runs, newest first; `next` pages on.
export const HISTORY_STATUS_PAGE_MAX = 20;

// Push registrations (M4a): the notification relay's device push tokens.
// An APNs device token is 32 bytes today and Apple allows longer ones; 100 bytes in hex is the legacy binary
// interface's bound, so a longer token is malformed.
export const APNS_TOKEN_MAX_LENGTH = 200;
// An FCM registration token is about 160 characters; 1,024 leaves room for format changes and still bounds the row.
export const FCM_TOKEN_MAX_LENGTH = 1024;
// A push capability is about 300 characters of base64url claims and signature; 1,024 bounds the header.
export const PUSH_CAPABILITY_MAX_LENGTH = 1024;
// A relay endpoint is its HTTPS origin, "/push/" and a 43-character token, under 300 characters for any
// sane origin; 2,048 is the common URL bound browsers and sources accept.
export const PUSH_ENDPOINT_MAX_LENGTH = 2048;
// Source status (M3b): which source message revisions of a chat the owner's tenant already holds.
// One request names at most two full history windows (500 messages each); at the longest ids (two
// 256-character opaque ids) 1,000 pairs are about 540 KB, inside the 1 MiB request body.
export const MAX_SOURCE_STATUS_MESSAGES = 1000;

// The WhatsApp pairing code on the phone's other screens (M11). WhatsApp does not publish how long a phone
// pairing code lives (whatsmeow lists it as unknown), so this is a display bound only: the Live Activity and the
// Android window count down to it, and the connector's own timeout failure is what ends them. Three minutes
// matches the owner's mock-up; a code that dies earlier is ended at once by that failure.
export const WHATSAPP_PAIRING_CODE_DISPLAY_MS = 180_000;
// Memories by source (P3-17): the chat screen asks only for the messages on screen. A screen shows about 30
// bubbles; 100 covers it with room to scroll, and at 256-character ids a request is about 26 KB, inside the
// 1 MiB body. The app asks again for the next rows as it scrolls, so no chat is capped.
export const MAX_MEMORIES_BY_SOURCES_REFS = 100;
// A message is rarely cited by more than a few memories. Each answer carries the memories' text, so up to 8 KiB
// each, and a request names up to 100 messages: 3 listed per message keep the worst case near 2.4 MB, and the
// popover shows two. `count` says the rest, which the memory search pages through.
export const MEMORIES_PER_SOURCE_MAX = 3;
// Remember this (P3-18): requests the device has not turned into a window yet. One person taps Remember this
// on a few messages at a time; 32 is more than a screen of taps, and the device reads them in one answer, so
// no pagination is needed. The next tap answers `too_many_open` until the device has taken some, which it does
// within seconds of the app's hint.
export const MAX_OPEN_REMEMBER_REQUESTS = 32;
// A store's proof of one purchase (P3-19): an App Store transaction is a compact JWS carrying Apple's three-certificate
// chain, about 4 KiB, and a Play purchase token is a few hundred characters. These bounds are well above both and keep
// one request small; the server verifies the proof against the store, so the bound is only a guard on size.
export const STORE_SIGNED_TRANSACTION_MAX_LENGTH = 8_192;
export const STORE_PURCHASE_TOKEN_MAX_LENGTH = 2_048;
// One restore lists the purchases the store still holds for the account. A person holds a handful of Space
// subscriptions, so a restore of 25 covers everyone; the app sends further ones in more requests.
export const STORE_RESTORE_MAX = 25;
// One page of a user's store subscriptions; the cursor pages on.
export const SUBSCRIPTION_PAGE_DEFAULT = 25;
export const SUBSCRIPTION_PAGE_MAX = 100;

// The plan catalogue (C134, the owner's tiers). Seats cap a paid Space's members, the owner included. A message counts
// against the monthly figure when it is in a committed ingest window the Space funds (C48), per Space per store billing
// period. Enterprise has no entry: an operator sets its seats and quota on each grant.
export const PLAN_PERSONAL_SEATS = 1;
export const PLAN_PERSONAL_MONTHLY_MESSAGES = 50_000;
export const PLAN_TEAM_SEATS = 10;
export const PLAN_TEAM_MONTHLY_MESSAGES = 1_000_000;
export const PLAN_COMPANY_SEATS = 100;
export const PLAN_COMPANY_MONTHLY_MESSAGES = 5_000_000;
// A new paid Space's one-time import gift, per seat, spent first by history so a first import of recent chats does
// not eat the first month's messages (C134).
export const IMPORT_GIFT_PER_SEAT = 10_000;
// The share of a period's monthly messages that history may spend, after the gift, before it pauses itself (C134). The
// rest stays for live messages, which keep flowing until the quota is spent; the Space may choose to continue and let
// history use the rest of the period. Half keeps a first import of a person's whole history from leaving the
// conversations of the next weeks without messages.
export const HISTORY_QUOTA_SHARE_PERCENT = 50;
// A store account holds one active subscription per subscription group (Apple) or product (Google), so each paid
// Space takes a store slot, `space1` to `space5`, and a Space's plan changes stay inside its slot. Five paid Spaces per
// store account covers a person or a small business and bounds what the owner creates in each console: five Apple
// subscription groups of three products, and five Play subscriptions of three base plans. Larger accounts are
// enterprise, provisioned by an operator grant that uses no store slot.
export const STORE_SLOTS_MAX = 5;
