// Package replay records WhatsApp's protocol events below the connector and
// scrubs them into fixtures that are safe to commit (RFC §9.2). It depends on
// whatsmeow, protobuf and waerror (whatsmeow only) alone, so V2-27 can move it
// into core/replay as it is.
//
// # What a recording is
//
// One JSON object per line (Line): an event whatsmeow dispatched, before
// mautrix-whatsapp handled it; a history chunk the event names; whatsmeow's
// result for a send; the connector's result for a Matrix event. Each value is
// scrubbed (Scrubber) before it is encoded, so nothing raw is written, and
// ReadRecording decodes each line back into whatsmeow's own types for a
// player.
//
// # What the scrubber guarantees
//
//   - Every string and bytes field is transformed unless a reviewed rule names
//     it a structural token and its value validates as one
//     (testdata/kept-fields.golden lists those fields).
//   - Key material, hashes, media URLs and direct paths become keyed bytes or
//     strings of the same length; JIDs, LIDs, numbers, ids and names map
//     through a keyed hash, consistently everywhere (a mention, a quote, an
//     edit target, the LID map); text becomes filler of the same length in
//     the same script; times move onto Epoch; floats are zeroed.
//   - The key is random per recording and never written.
//   - The same key and input give the same bytes.
//
// The tests prove it by planting a unique value in every field of every type
// a recording holds, and of every protobuf message they reach, and finding
// none afterwards.
//
// # Recording workflow (V1-14)
//
//  1. Build the recorder runtime: scripts/build-mobile.sh --recorder. It is
//     never shipped; release builds hold no recorder (TestAReleaseBuildHoldsNoRecorder).
//  2. Arm it: create a directory named recorder next to the app's protected
//     connector database. An unarmed recorder build records nothing.
//  3. Record one case per app session, at human pace (C130). Open starts
//     recorder/<start>.jsonl; Close writes <start>.report.json, which says by
//     field what was kept, mapped or dropped, with no values.
//  4. Copy both files off the device to a scratch directory outside the
//     repository.
//  5. Review the diff summary:
//     go run ./replay/cmd/review -against <committed recording> <recording>.
//     It lists lines by type, withheld lines, any real date, every
//     token-shaped value and every other string in full (the inline history
//     decoded), and the change from the committed recording. A real name,
//     word, number or date stops the commit: the scrubber gets a rule and a
//     test first, then the case is recorded again.
//  6. Approve: put the recording at testdata/whatsapp/<case>/recording.jsonl
//     and run the review again with -approve -reviewer <name>. The stamp,
//     <recording>.review, holds the sha256 of the exact bytes reviewed.
//     TestEveryCommittedRecordingIsReviewed fails for a recording without a
//     matching stamp, so nothing unreviewed or edited after review passes.
//  7. Commit the recording with its stamp.
package replay
