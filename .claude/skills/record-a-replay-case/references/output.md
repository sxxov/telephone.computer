# Reading the review of output, and how its stamps are ruled

Output made from stamped recordings sits under a network's testdata beside the cases: a replay's golden, and an
upgrade fixture's goldens and databases (`core/networks/<network>/testdata/upgrade/<pins>/`, proposal 0057). Nothing
decodes such a file to check it against a scrub, as the review checks a recording, so the review shows it whole and
the reviewer reads it all.

## What the review shows
- **A golden**, or any UTF-8 text: the file whole.
- **A SQLite database**, known by its header whatever its name (`core/replay/database.go#ReviewDatabase`), read through
  the driver the core writes with, opened immutable so reading writes nothing:
  - its digest, its pages, their size and how many are free;
  - every schema entry with its SQL whole, a trigger's body too;
  - every row of every table, each text quoted (a value cannot start a line of its own), each column read as SQLite
    holds it, never as the driver converts its type; a blob by its size and every run of four or more readable
    characters in it, where a serialised message's text shows; a virtual table's rows through the tables its module
    keeps them in;
  - for the reviewer to judge: each column's integers that read as a real time, and every run of four or more
    readable characters in the file's bytes that no row, blob or schema entry holds, by its offset, which a deleted
    row, a free page or a page's free space leaves. A record's header bytes read as a few characters by chance
    (`S1#1;`); a word is content.

## What approval refuses
- A database with an anomaly, so its rows may not be all its bytes hold: a `-wal`, `-journal` or `-shm` file beside it,
  a failed integrity check, text not in UTF-8.
- A file that is neither UTF-8 text nor a SQLite database: nothing shows it.
- In the rows and the lists, a real name, word, number or time stops the commit, as in a recording's review.

## Rulings (the security engineer's, 2026-12-19, for proposal 0057)
1. **One approver, one path.** Only `core/replay/review.go#ReviewApprover` approves, through
   `core/replay/cmd/review` with `-approve`, which takes `core/replay/review.go#ApproveReviewOutput` for every output
   file, a database among them, and writes the one stamp form, `<file>.review`. No database has a stamp of its own kind.
2. **Enforcement by place.** `core/replay/review_test.go#findUnstampedOutput` holds every file under a network's
   testdata to a stamp by where it sits: a fixture's `data/*.sqlite` as any golden, with no name, extension or folder
   exempt (proposal 0036). `core/replay/review.go#CheckReview` reads bytes alone, never a database's rows.
3. **The exact bytes.** A stamp holds `core/replay/review.go#HashForReview` of the file's own bytes: UTF-8 text under
   `shared/digest/domains.go#ReviewedText`, as every stamp so far, and other bytes in hex under
   `shared/digest/domains.go#ReviewedBytes`, never a dump, a rendering or a rebuild. A fixture written again or edited
   at other pins differs in its bytes, so its stamp fails the sweep.
4. **Goldens keep their own stamps**, digests, enum names and numbers alone or not: exempting them would take a list or
   a reading of their content, which enforcement by place forbids, and an enum name or a number can still be content.
   A path-only hand edit (proposal 0057's golden upkeep) costs one review, never a recording's: run the review on the
   fixture's folder, where only the edited goldens wait (the databases' stamps still cover their unchanged bytes), read
   each one's `git diff`, which must change paths alone, and approve.
5. **Digests of stored values.** Twelve hex digits of an unkeyed SHA-256 of a stored value
   (`digest.StoredValue`) may sit in a committed golden only in an upgrade fixture, beside the stamped databases that
   hold the values themselves, made only from stamped recordings. An unkeyed digest of a short value is reversed by
   guessing, so it hides nothing: it is allowed because the values beside it are reviewed test data, not because it
   protects them. The domain is never used on a real account's value, nor at run time, nor in a log, an error or a
   metric.

## What the review does not show
- Text inside a compressed or encrypted blob, and a run of fewer than four readable characters, in a blob or outside a
  row.
- Rowids, which no column names.
- Numbers outside a row: an integer or a real a deleted row, a free page or a page's free space still holds (a phone
  number stored as an INTEGER, a time) is no readable run, so neither the residue nor the times list it.
- Residue that equals a shown value. Every value is blanked wherever it occurs in the file, and a run that is part of
  any shown value counts as held: the schema's long SQL comments among them, so a deleted row whose text is a phrase of
  a comment, or another row's, is not listed. It is content the review shows elsewhere.

What covers them is where the fixture comes from: a fixture's databases are written only by replaying stamped
recordings into the fake server, never by a real account, so the commit that adds one names how it was written.

The stamp is a guard, not a proof: anyone can pass `-reviewer security-engineer`. What holds the line is the security
engineer reviewing the diff that adds each file and its stamp, which `lint.yml`'s place custody routes to that review
by listing the network's testdata (`tools/internal/scope/custody.go#Custody`).
