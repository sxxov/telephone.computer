// Package replay records WhatsApp's protocol events below the connector and
// scrubs them into fixtures that are safe to commit (RFC §9.2). It depends
// on whatsmeow, protobuf, shared/digest and its own layout alone. Outside
// it, only tests and files that only the recorder build compiles import it
// (the layers analyzer), so no release build records.
//
// # What a recording is
//
// One JSON object per line (Line): an event whatsmeow dispatched, before
// mautrix-whatsapp handled it; a history chunk the event names; whatsmeow's
// result for a send; the connector's result for a Matrix event. Each value is
// scrubbed (Scrubber) before it is encoded, so nothing raw is written, and
// ReadRecording decodes each line back into whatsmeow's own types for a
// player. A line that does not decode fails the whole recording, named by
// its number and the stage that refused it, quoting nothing of it.
//
// # What the scrubber guarantees
//
//   - Every string and bytes field is transformed unless a reviewed rule names
//     it a structural token and its value validates as one (kept-fields.golden
//     lists those fields); an emoji field keeps exactly one emoji.
//   - Key material, hashes, media URLs and direct paths become keyed bytes or
//     strings of the same length, but for a sealed payload the scrubber could
//     open, which is its scrubbed content sealed again (below); JIDs, LIDs, numbers, ids (integer ids,
//     phone numbers and usernames too) and names map through a keyed hash,
//     consistently everywhere (a mention, a quote, an edit target, the LID
//     map); text becomes filler of the same length in the same script,
//     keeping only spaces, punctuation and ASCII symbols; floats, amounts and
//     the primary phone's message counter (a history message's msgOrderID)
//     are zeroed.
//   - A JID's user maps however short it is; only WhatsApp's own account
//     ("0") and status broadcast stay. A bare server ("bot", "lid") is a JID
//     only in a field named for one; anywhere else it is text.
//   - Every integer that reads as a real time (firstRealYear to
//     lastRealYear, in seconds down to nanoseconds) moves onto Epoch whatever
//     its field's name, except a size of a file in a field size-fields.golden
//     lists. An integer whose name or path says id, time or amount maps,
//     rebases or is zeroed. Any other integer stays as structure (a count, a
//     length, a duration, an enumeration), and the review flags one of
//     minPhoneNumber's nine digits or more in a field off the reviewed
//     structure list (structure-fields.golden).
//   - The key is random per recording and never written.
//   - The same key and input give the same bytes.
//
// The tests prove it by planting a unique value in every field of every type
// a recording holds, and of every protobuf message they reach (through
// interfaces too), a real time in every integer, and finding none afterwards.
//
// # Sealed payloads, and what is not recorded yet
//
// An edit from a phone (secretEncryptedMessage), an encrypted reaction and a
// comment carry their content sealed under the message secret of the message
// they change. The scrubber remembers, in memory only, each real secret it
// scrubs (a message's, a sent message's, a history message's), opens a later
// payload with it, scrubs the content as any message, and seals it again
// under a synthetic secret: the keyed bytes the original's messageSecret
// became, with the mapped nonce and the mapped ids and JIDs in whatsmeow's key
// derivation. A client that receives the scrubbed original opens the scrubbed
// change as whatsmeow does. The review opens it the same way, with the secret
// the original's line carries, and checks the content. A payload whose
// original the scrubber did not see (it came before the recording) stays
// keyed bytes, which nothing opens: record the original in the same case.
//
// An event's or a poll's edit stays keyed bytes until a case records one.
// Poll votes are sealed too, but their content is hashes of the poll's
// options, which no longer match once the options are filler; they stay keyed
// bytes, so record no poll-vote case. Media files are encrypted with their
// media key, which the scrubber maps; they are not recorded.
//
// # Recording workflow
//
//  1. Run the recorder on a Mac, built with the recorder tag (RFC §9.2): it
//     opens the network's connector (bridgev2, mautrix-whatsapp and
//     whatsmeow, tapped at connector.NewMC) and links it to the test number
//     as a companion. Its directory holds the companion's session: it must be
//     outside any checkout (the command refuses one inside) and is deleted
//     after unlinking. No app build records.
//  2. It arms itself: the directory named recorder beside its database makes
//     each run one recording. A recorder build without that directory
//     records nothing.
//  3. Record one case per run, at human pace (C130), from commands on its
//     standard input. Open starts recorder/<start>.jsonl; Close writes
//     <start>.report.json, which says by field what was kept, mapped or
//     dropped, with no values.
//  4. Review both files where they are, outside the repository. The command
//     prints aliases, kinds and counts only, and a runtime error by its kind.
//  5. Review the diff summary:
//     go run ./core/replay/cmd/review -against <committed recording> <recording>,
//     or name the folders, and every recording in them that waits for a
//     stamp is reviewed.
//     It decodes each line into its whatsmeow type, walks it as the scrubber
//     did (the inline history included) and checks each value against what
//     its field's treatment writes. ANOMALIES, listed in full, are values no
//     scrub writes: a rune outside the filler's alphabet, a JID user outside
//     the JID grammar, a verbatim value in a field off the reviewed list, a
//     real time as a time or a number, a non-zero float, a line not in the
//     recorder's encoding, a gap in the line numbers (a line the recorder
//     attempted and lost). It also lists, in full, what a person must judge
//     (every value kept verbatim, every mapped JID, every masked name), the
//     withheld lines, and the change from the committed recording. An
//     anomaly, or a real name, word or number in those lists, stops the
//     commit: the scrubber gets a rule and a test first, then the case is
//     recorded again.
//  6. Approve: the security engineer (Approver) runs the review again with
//     -approve -reviewer security-engineer, on the recording where it is,
//     beside its report (replay.Approve, which every path goes through). It
//     refuses a recording with an anomaly or a withheld line, and one whose
//     report is missing, does not count lost observations, or counts any
//     (one lost at the end leaves no gap in the numbers). The
//     stamp, <recording>.review, holds the digest of the exact bytes
//     reviewed (ReviewedDigest) and the date. The recording and its stamp
//     are copied byte for byte to
//     core/networks/<network>/testdata/<case>/recording.jsonl{,.review}; the
//     report stays outside. TestEveryCommittedRecordingIsReviewed fails for
//     a committed recording without the Approver's dated stamp for its
//     bytes, and for any file under core/replay/testdata/<network>/ without
//     one, a replay's golden among them. The stamp is a guard, not a
//     proof: anyone can pass -reviewer security-engineer. What holds the
//     line is the security engineer reviewing the diff that adds each
//     recording and its stamp, with kept-fields.golden, size-fields.golden
//     and structure-fields.golden in that review; a scrubber change that
//     alters any of the lists gets a fresh security review.
//  7. Commit the recording with its stamp.
package replay
