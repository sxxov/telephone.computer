---
name: record-a-replay-case
description: Record a network's protocol events from the test number as a scrubbed replay case, review the scrub, have the security engineer stamp it, and commit it as a seed case; stamp the output made from one (a replay's golden, an upgrade fixture's database). Use when a replay test needs a case no committed recording holds, when a scrubber change asks for a case to be recorded again, when the review of a recording lists an anomaly, or when a golden or database under a network's testdata needs its stamp.
---

# Record a replay case

## Steps
1. Choose one case: the smallest exchange on the test number that shows the behaviour, done at human pace (C130).
   A sealed change (a phone's edit, an encrypted reaction, a comment) is recorded in the same case as its original;
   record no poll vote ([sealed changes](references/sealed.md)).
2. Build `core/cmd/devclient` with the recorder tag, give it a session folder outside any checkout, and link it to the
   test number as a companion.
3. Arm it: make the folder `recorder` beside its database. Without it a recorder build records nothing.
4. Run the case from its standard input, one case per run. Opening writes `recorder/<start>.jsonl`; closing writes
   `recorder/<start>.report.json`, counts by field and no values.
5. Review both where they are, never inside the repository:
   `go run ./core/replay/cmd/review -against <committed recording> <recording>`, or name the folders to review every
   recording waiting in them. Read every anomaly and every list ([reading the review](references/review.md)).
6. An anomaly, or a real name, word or number in a list: stop, and delete the recording and its report. Give the
   scrubber a rule and a test that fails without it (the `add-test` recipe), rebuild with it, and record again from
   step 3 on the same session.
7. Ask the security engineer to approve: the same review with `-approve -reviewer security-engineer`, on the recording
   where it is, beside its report. It writes the stamp `<recording>.review`.
8. Copy the recording and its stamp byte for byte to `core/networks/<network>/testdata/<case>/recording.jsonl` and
   `recording.jsonl.review`. Leave the report outside.
9. Delete the run's recording and report outside, unlink the companion and delete its session folder.
10. Commit the recording with its stamp, and a changed reviewed list with them; the security engineer reviews that diff.
11. Output made from stamped recordings (a replay's golden; an upgrade fixture's goldens and databases) is
    stamped where its test wrote it, never written again to be stamped. Read all of it:
    `mise exec -- go run ./core/replay/cmd/review <folder>` shows each waiting golden whole and each database row by row
    ([reading the review of output](references/output.md)). Then the security engineer runs the same with
    `-approve -reviewer security-engineer`, which writes `<file>.review` beside each.
12. After a hand edit of a golden (a field path renamed upstream), run the same on its folder: only the edited golden
    waits. Read its `git diff`, which changes paths alone, and approve it.
13. Commit each file with its stamp; the security engineer reviews that diff.

## Reference
- `core/networks/whatsapp/testdata/phone-sends/recording.jsonl`: a committed case, beside its stamp.
- `core/networks/whatsapp/recorder_tap.go#StartRecorderTap`: the tap a recorder build hands the connector, which
  scrubs under a key it draws and never writes.
- `core/replay/cmd/review`: the review; `core/replay/review.go#ApproveReview`, the one approval every recording takes,
  and `core/replay/review.go#ApproveReviewOutput`, the one every output takes, a database too.
- `core/replay/database.go#ReviewDatabase`: what a database's review shows and refuses.
- `core/replay/review.go#HashForReview`: the digest a stamp holds of a file's exact bytes.
- `core/replay/review_test.go#findUnstampedOutput`: the sweep that holds every file under a network's testdata by its
  place.
- `core/replay/scrubber_test.go`, `core/replay/sealed_test.go`, `core/replay/recorder_test.go` and
  `core/replay/review_test.go`: what the scrub, the recorder and the review guarantee, a test name each.
- `core/replay/testdata/kept-fields.golden`, `core/replay/testdata/size-fields.golden` and
  `core/replay/testdata/structure-fields.golden`: the reviewed lists of what may survive a scrub.
- `core/harness/recordings/recordings.go#ReadCase`: how a replay test reads the case.

## Done when
- The review lists no anomaly and no withheld line, and the approval wrote the stamp.
- `mise run check` passes: `core/replay/review_test.go#TestEveryCommittedRecordingIsReviewed` holds the stamp to the
  committed bytes of every file under a network's testdata, a database's too, and `core/replay/review_test.go#TestTheReviewOfEachRecordedCaseHasNoAnomaly` reviews the case again.

## Anti-patterns
- Editing a recording or cutting a line from it: the stamp covers its exact bytes. Fix the scrubber and record again.
- A session folder or a raw recording inside a checkout: keep both outside, and delete the session once unlinked.
- Committing the report: it is the run's own, and stays outside.
- Leaving a run's recording, its report, or a linked companion behind on any path, a stopped one too: delete the
  recording and report once copied or refused, and unlink the companion and delete its session when you are done.
- A test that writes a recording's line as a literal: read the case with `core/harness/recordings/recordings.go#ReadCase`.
- Exempting a file under testdata from its stamp, by name or by kind: stamp it. The review refuses bytes it cannot
  show, so make the file one it shows (text, or a SQLite database), or keep it out of testdata.
- Stamping a dump, a rendering or a rebuild of a database: the stamp covers the committed file's own bytes.
