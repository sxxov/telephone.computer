/** The words of a list or a page while it reads, fails or has more to read. */

/** "Reading members…": what is being waited for. */
export function reading(noun: string): string {
  return `Reading ${noun}…`;
}

/** "Could not read the members.": a read that failed. */
export function couldNotRead(noun: string): string {
  return `Could not read ${noun}.`;
}

/** "Show more members": the row that reads the next page where scrolling cannot. */
export function showMore(noun: string): string {
  return `Show more ${noun}`;
}

/** "This chat is not on this phone.": what a screen says when the thing it was asked to show is gone. */
export function notOnThisPhone(what: "chat" | "message"): string {
  return `This ${what} is not on this phone.`;
}
