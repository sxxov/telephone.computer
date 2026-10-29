package mobile

import "time"

// The history chunk guard's bounds (W1, C131, C150). WhatsApp keeps each chunk
// of the first history sync as a blob on its media host and tells the phone
// where. The connector's queue asks for a blob again at once when a download
// fails and holds every later chunk behind it, so the guard (history_guard.go)
// spaces the asks and, for a blob that is gone, gives it up.

// historyChunkBackoff is the wait before the next ask for a chunk after one
// that failed, by the number of failures so far (the last value repeats): long
// enough that a refused chunk costs the media host a handful of requests, short
// enough that a blob which was only late is fetched within seconds.
var historyChunkBackoff = []time.Duration{2 * time.Second, 4 * time.Second, 8 * time.Second, 16 * time.Second, 30 * time.Second}

// historyChunkGoneLimit is how many times the media host may answer that a
// chunk is gone (403, 404 or 410) before it is given up: a blob WhatsApp has
// dropped does not come back, and two asks after the first leave room for a
// host that had not yet seen it.
const historyChunkGoneLimit = 3

// historyChunkFailureLimit is how many other failed asks (a server error, a
// blob that arrived but would not decrypt or store) a chunk gets before it is
// given up. A phone that is simply offline does not count: its asks only back
// off, and the chunk is asked for again when the network returns.
const historyChunkFailureLimit = 6

// historyGuardTracked bounds how many chunks the guard remembers at once. A
// first sync is a few dozen chunks; the oldest is forgotten past this.
const historyGuardTracked = 256

// historyReceiptTimeout bounds the one request that asks the phone to send a
// given-up chunk again.
const historyReceiptTimeout = 15 * time.Second
