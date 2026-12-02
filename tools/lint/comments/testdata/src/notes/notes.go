package notes

// A ticket's id, a status and a marker with no reason are each reported where the comment starts; a bare citation of
// a locked decision or of the spec, a ticket's word in prose, a marker with its reason, a wait that says what code
// does and a directive are not.

// The chat list waits on the core's first snapshot (C12, RFC §9.2), as CH-4 and ME-3 have it, and AP-07 warns.
func loadList() {}

// Carried over from V2-35 for the replay. // want "^V2-35 is a ticket id"
func replay() {}

/* Drawn as O-9 asked. */ // want "^O-\\d is a ticket id"

func drawList() {}

// The archive is not built yet. // want `^"not built" notes a status`

// A method the core has not built fails. // want `^"not built" notes a status`
func openArchive() {}

// The owner has yet to choose its colour. // want `^"The owner has yet to" notes a status`
func paintBadge() {}

// For now the badge is grey. // want `^"For now" notes a status`
func greyBadge() {}

// The send waits for proposal 0031. // want `^"waits for proposal" notes a status`
func sendLater() {}

// A row waits for its height before it rises: V2 of the format, pages 3-4.
func moveRow() {}

/* TODO */ // want "^a TODO or FIXME without a reason"

func drawTicks() {}

/* FIXME(owner): */ // want "^a TODO or FIXME without a reason"

func drawMarks() {}

// TODO: the core sends no read receipts to draw, so the ticks stay grey until it does.
func drawReceipts() {}

// TODO: V2-35 lands. // want "^V2-\\d+ is a ticket id"
func drawTodo() {}

func waitForNow() {
	//lint:ignore V2-35 for now
	waitForNow()
}
