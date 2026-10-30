// Hosted libSQL's parser rejects ORDER BY inside an aggregate's arguments, though its SQLite accepts it, so
// statements build their JSON arrays unordered and the caller sorts the parsed array.

/** A citation as a statement builds it: [source message id, revision, sent at]. */
type CitationTuple = readonly [string, string, string];

/** SQLite's BINARY collation for the ASCII ids and timestamps these arrays hold. */
export function binaryOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Oldest first: by sent time, then source message id, then revision. */
export function oldestCitationFirst(
  a: CitationTuple,
  b: CitationTuple,
): number {
  return (
    binaryOrder(a[2], b[2]) ||
    binaryOrder(a[0], b[0]) ||
    binaryOrder(a[1], b[1])
  );
}
