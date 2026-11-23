package computer.telephone.app

// LedgerComment and WhatComment over app, where every module's rules apply.

// The chat list waits on the core's first snapshot (C12, RFC 9.2), as CH-4 has it: a citation is no ticket.
fun loadList() = Unit

// Carried over from V2-35 for the replay. // want "^LedgerComment: V2-35 is a ticket id"
fun replay() = Unit

/** Drawn as O-9 asked. // want "^LedgerComment: O-9 is a ticket id" */
fun drawList() = Unit

// The archive is not built yet. // want "^LedgerComment: .not built. notes a status"
fun openArchive() = Unit

// The owner has yet to choose its colour. // want "^LedgerComment: .has yet to. notes a status"
fun paintBadge() = Unit

// The send waits for proposal 0031. // want "^LedgerComment: .waits for proposal. notes a status"
fun sendLater() = Unit

// A row waits for its height before it rises, and a failed send stays failed for now or for good.
fun moveRow() = Unit

/* TODO */ // want "^LedgerComment: a TODO or FIXME without a reason"
fun drawTicks() = Unit

/* FIXME(owner): */ // want "^LedgerComment: a TODO or FIXME without a reason"
fun drawMarks() = Unit

// TODO: the core sends no read receipts yet to draw, so the ticks stay grey until it does.
fun drawReceipts() = Unit

// The rise lasts 300 milliseconds.
const val RISE_MS = 300 // want "^WhatComment: the comment restates 300"

// The label reads "Send".
const val SEND = "Send" // want "^WhatComment: the comment restates .Send."

// Long enough to follow with the eye, short enough not to hold up a send.
const val FALL_MS = 250

// The first frame only measures, so a count starts from the second: frame 2.
fun countFrames(frame: Int) = frame - 2

// loadChat loads the chat.
fun loadChat(chat: String) = chat // want "^WhatComment: the comment only restates loadChat and its signature"

// loadRows loads a chat's rows before its title, so the timeline draws first.
fun loadRows(chat: String) = chat
