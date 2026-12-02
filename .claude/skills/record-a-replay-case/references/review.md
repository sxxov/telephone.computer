# Reading the review of a recording

The review (`core/replay/cmd/review`) decodes each line into its whatsmeow type, walks it as the scrubber did (an
inline history too) and checks each value against what its field's treatment writes. It prints the values a person
must judge in full: a recording holds only what the scrubber wrote, so a raw value it prints is what the review is
there to catch.

## Anomalies: each one stops the commit
A value no scrub writes:
- a rune outside the filler's alphabet;
- a JID whose user is outside the JID grammar;
- a verbatim value in a field off `core/replay/testdata/kept-fields.golden`;
- a real time, as a time or as a number, in a field off `core/replay/testdata/size-fields.golden`;
- a number of a phone's length in a field off `core/replay/testdata/structure-fields.golden`;
- a float that is not zero;
- a line not in the recorder's encoding, or a gap in the line numbers (a line the recorder attempted and lost);
- a sealed payload whose content, opened with the secret its original's line carries, holds any of the above.

## What a person judges
Listed in full: every value kept verbatim, every mapped JID, every masked name, the withheld lines, and the change
from the committed recording named by `-against`. A real name, word or number in any of them stops the commit as an
anomaly does.

## Approval
`core/replay/review.go#ApproveReview` refuses a recording with an anomaly or a withheld line, and one whose report is
missing, does not count lost observations, or counts any: an observation lost at the end leaves no gap in the numbers,
so the report is its one trace. The stamp holds the digest of the exact bytes reviewed and the date.

The stamp is a guard, not a proof: anyone can pass `-reviewer security-engineer`. What holds the line is the security
engineer reviewing the diff that adds each recording and its stamp, with the three reviewed lists. A scrubber change
that alters any list gets a fresh security review.
