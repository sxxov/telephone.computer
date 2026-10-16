import type { SourceNetwork } from "@common/contracts/source";
import { networkLabel } from "../chats/format";

/** "6 members" or "1 member"; null while the member count is not known. */
function membersText(count: number | null): string | null {
  if (count === null) return null;
  return `${String(count)} ${count === 1 ? "member" : "members"}`;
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
