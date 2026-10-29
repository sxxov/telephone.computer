package sync

import "time"

// Live windows (target §12, ingest.md I08).

// LiveWindowQuietMS: a chat quiet for ten seconds has finished its exchange,
// so its window flushes then and replies are classified within seconds of
// the last message rather than at the end of the day.
const LiveWindowQuietMS = 10_000

// LiveWindowMaxMessages: one live window is at most one events frame
// (MAX_FRAME_EVENTS); a busier chat flushes every hundred messages.
const LiveWindowMaxMessages = 100

// History windows (ingest.md I07, history-import.md).

// historyWindowTokens: about 24,000 tokens of messages is one extraction
// segment with room for context (EXTRACT_SEGMENT_BYTES is 256 KiB of
// request), so a window is one model call; a busier day splits.
const historyWindowTokens = 24_000

// historyWindowMessages: a window of short messages still stops at 500, so a
// history job of 64 windows stays within its 4,000-message bound in a few
// windows rather than one.
const historyWindowMessages = 500

// historyMessageTokens is the metadata one message adds to its text's
// estimate: ids, sender and time as the prompt shows them.
const historyMessageTokens = 16

// historyBytesPerToken is the usual English and Malay rate; Chinese text
// runs closer to one token per character, which the 500-message cap bounds.
const historyBytesPerToken = 4

// historyDayOverlapMessages and historyDayOverlapGap: a conversation still
// going at local midnight keeps up to twenty more messages, each within
// thirty minutes of the one before, in the window of the day it started, so
// the day split does not cut an exchange in half. Windows never share a
// message: a history run's windows may not overlap (P2-08).
const historyDayOverlapMessages = 20

const historyDayOverlapGap = 30 * time.Minute

// Queue retries.

// retryBase and retryMax: a failed item retries after a second, doubling up
// to ten minutes, so a short outage costs seconds and a long one a few
// requests an hour.
const retryBase = time.Second

const retryMax = 10 * time.Minute

// maxAttempts: twelve failures in a row (about an hour of backoff) mark an
// item failed; the status shows it, and nothing retries it on a timer.
const maxAttempts = 12

// notEntitledRecheck: after the API answers not_entitled for a chat, the
// service asks again after an hour. It is a safety net only (C120): a change
// on this phone asks again at once (M3c), and one made on another device or
// by another member reaches this phone through the change feed, read at
// start, on return to the foreground and when a push rings (M7). The hour
// bounds how long a missed read or a dropped push can hold a funded chat
// back, at one lock request an hour per unfunded chat.
const notEntitledRecheck = time.Hour

// quotaRecheckMin and quotaRecheckMax bound how long a chat waits after the API
// refused it as quota_exhausted (C134). The API's Retry-After is the end of the
// Space's period, up to a month away, and a renewal or an upgrade reaches this
// phone through the change feed, so the wait is that time. The floor keeps a
// refusal whose period just ended (a renewal still on its way) from becoming a
// request a second; the ceiling bounds how long a missed read or a dropped push
// can hold a Space's chats back, at one request a day per parked chat.
const (
	quotaRecheckMin = time.Minute
	quotaRecheckMax = 24 * time.Hour
)

// spendHoldMin and spendHoldMax bound how long a chat's queued items wait after the API answered a job's stream
// ticket llm_budget_reached (C141, C143): OpenAI's spend limit refused the job and it runs again later. The API's
// Retry-After is the time until then, about 30 seconds. The floor keeps a job about to run from becoming a request a
// second, and the ceiling is also the wait when the answer names none. The refusal is no failure of the item: it
// waits without spending a try or an attempt, so a limit that stands for days never gives up a queued window.
const (
	spendHoldMin = 5 * time.Second
	spendHoldMax = retryMax
)

// streamAttempts bounds the ticket and connect retries of one job stream,
// each after the server's Retry-After (at most 60 s): two hours behind a
// full queue, then the item backs off.
const streamAttempts = 120

// requestTimeout bounds one API request; a stalled request is retried by the
// queue instead of holding a lane.
const requestTimeout = 15 * time.Second

// releaseTimeout bounds one lock release, which a stopping service waits
// for: past it the lock is left to expire on the server, a lease at most.
const releaseTimeout = 2 * time.Second

// streamReadTimeout bounds one read of the job socket: the longest a healthy
// worker is quiet is a commit waiting for its tenant's migration, which the
// worker bounds at ten minutes (COMMIT_MIGRATION_WAIT_MS); five more cover its
// model calls. The phone's network can drop a socket without telling it, and
// nothing else ends such a read. The read ends the stream as closed with the
// code read_timeout, and the stream asks for a new ticket.
const streamReadTimeout = 15 * time.Minute

// streamSilentMax: this many streams of one job in a row that end on
// read_timeout with no frame between fail it as worker_silent, which the
// item retries with its own backoff, so a hung worker costs half an hour at
// most before the item backs off.
const streamSilentMax = 2

// readPage bounds one read of a chat's observations while planning.
const readPage = 1000

// knownLookupPage bounds the message ids one read of the known sources binds
// (M3b), far under SQLite's host parameter limit: one history window at most.
const knownLookupPage = historyWindowMessages

// rememberListMax is MAX_OPEN_REMEMBER_REQUESTS: the API never has more open
// Remember this requests than this, so a longer list is not one it sent and
// the rest is ignored.
const rememberListMax = 32

// mediaMaxBytes: an attachment larger than the worker's window buffer
// (WINDOW_BUFFER_BYTES, 16 MiB) could never be kept, so it is not fetched.
const mediaMaxBytes = 16 << 20

// Import coverage (M10, FT-10).

// coverageChatsMax: one read of per-chat coverage sums the history runs of
// at most a hundred chats (NATIVE_PAGE_MAX), each a payload of up to 4,096
// window descriptors (MAX_HISTORY_RUN_WINDOWS) that SQLite parses; a Space
// with a thousand chats reads ten pages, each far inside the read's timeout,
// and the app reads on with the cursor.
const coverageChatsMax = 100

// The setup checklist (C131, target §10). A fact may stay working or failing
// for its budget before it counts as stuck: the screen then shows the reason
// and the fix. Each budget is measured from the fact's last progress (its
// state, code or counts moving), so a slow but moving import is not stuck.

// setupBudgetDevice: registering the device is one request; its failures back
// off 1, 2, 4, 8, 16 and 32 seconds, so two minutes cover six attempts.
const setupBudgetDevice = 2 * time.Minute

// setupBudgetChats: a page of 100 chats is one request, so a thousand chats
// are ten requests; five minutes covers them with a few retried pages.
const setupBudgetChats = 5 * time.Minute

// setupBudgetHistoryStart: WhatsApp starts sending the history within a
// minute or so of pairing when the phone is online; three minutes without a
// first chunk means the phone is offline or WhatsApp is closed on it.
const setupBudgetHistoryStart = 3 * time.Minute

// setupBudgetHistory: chunks of the history reach the phone every few seconds
// and chats are made from each as it lands, so a minute with no count moving
// means the transfer stopped (owner, C150: a chunk that never arrives shows its
// reason and fix after a minute, not ten). A chunk WhatsApp no longer has is
// given up in about half a minute and shows this way at once.
const setupBudgetHistory = time.Minute

// setupBudgetService: the app starts the sync service right after sign-in;
// thirty seconds without a start means the app did not.
const setupBudgetService = 30 * time.Second

// setupBudgetPush, setupBudgetSpace and setupBudgetSuggestion bound the facts
// the app reports: the push token's registration with the relay is a few
// requests, the Space's provisioning job runs in tens of seconds, and the
// first suggestion is one generation job behind that provisioning.
const (
	setupBudgetPush       = 2 * time.Minute
	setupBudgetSpace      = 5 * time.Minute
	setupBudgetSuggestion = 5 * time.Minute
)

// setupNotifyGap: local writes arrive by the thousand during an import, so
// the passes they trigger run at most once a second, the last one trailing.
const setupNotifyGap = time.Second

// deviceSuccessorMax: the device fact derives at most this many successor
// installation ids in one ensure when the account revoked the one it
// registered with; past it the person signs in again.
const deviceSuccessorMax = 3

// setupPassesMax bounds the passes one trigger may chain (each ensure's end
// triggers one more) before the loop waits for the next trigger or backoff.
const setupPassesMax = 8
