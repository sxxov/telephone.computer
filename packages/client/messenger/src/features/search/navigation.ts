import type { SourceNetwork } from "@common/contracts/source";
import type { MemoryResult } from "../memories/results";
import type { SearchRow } from "./merge";

/** The screens the sheet opens: a message's chat, and a memory's sources. */
type SearchTarget =
  | {
      pathname: "/chats/[chatKey]";
      params: { chatKey: string; network: SourceNetwork };
    }
  | {
      pathname: "/memories/sources";
      params: { memoryId: string; owner?: string };
    };

/** What the sheet asks of the router; the screen passes the app's. */
type SearchRouter = {
  readonly back: () => void;
  readonly push: (target: r<SearchTarget>) => void;
  readonly dismissTo: (target: r<SearchTarget>) => void;
};

/** The system keyboard, which the search field keeps open while the sheet is on show. */
type KeyboardHandle = { readonly dismiss: () => void };

/**
 * Where the sheet's controls lead: back, a message's chat, a memory's
 * sources. Leaving for another screen puts the keyboard away first: the
 * field keeps it open, and over the Sources sheet it hid the memory's
 * messages.
 */
export function searchNavigation(
  router: r<SearchRouter>,
  keyboard: r<KeyboardHandle>,
  scoped: boolean,
) {
  return {
    close: () => router.back(),
    openMessage: (row: r<SearchRow>) => {
      const target = {
        pathname: "/chats/[chatKey]",
        params: { chatKey: row.match.chatKey, network: row.network },
      } as const;
      keyboard.dismiss();
      // A search of one chat returns to that chat; a search of every chat opens it above the results.
      if (scoped) router.dismissTo(target);
      else router.push(target);
    },
    openSources: (memory: r<MemoryResult>) => {
      keyboard.dismiss();
      router.push({
        pathname: "/memories/sources",
        params: {
          memoryId: memory.id,
          // Another member's memory is read from their database, which the route names.
          ...(memory.owner.kind === "own"
            ? {}
            : { owner: memory.owner.tenantId }),
        },
      });
    },
  };
}
