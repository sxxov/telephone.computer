import type { SourceNetwork } from "@common/contracts/source";
import { countText } from "../../lib/format";
import { networkLabel } from "../../lib/network";

/** "6 members" or "1 member"; null while the member count is not known. */
function membersText(count: number | null): string | null {
  if (count === null) return null;
  return countText(count, "member");
}

/** The header's second line: the member count when known, else the source app's name. */
export function detailText(
  network: SourceNetwork,
  memberCount: number | null,
): string {
  return membersText(memberCount) ?? networkLabel(network);
}

/** The caption that ends the screen: it says why some options are missing. */
export function sourceCaption(network: SourceNetwork): string {
  return `Options follow what ${networkLabel(network)} supports for this chat.`;
}

/** What Remove from Space does, under the row and in its confirmation. */
export function removeFromSpaceText(spaceName: string): string {
  return `Memories from this chat stop being shared with ${spaceName} members.`;
}

/**
 * The start of a message for a list row: the whole of it up to `limit`
 * characters, else its first words and an ellipsis. It cuts at a space when
 * one is near the end, so a word is not split.
 */
export function previewOf(words: string, limit: number): string {
  if (words.length <= limit) return words;
  const cut = words.slice(0, limit);
  const space = cut.lastIndexOf(" ");
  return `${cut.slice(0, space > limit / 2 ? space : limit).trimEnd()}…`;
}
