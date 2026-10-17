import type { SourceNetwork } from "@common/contracts/source";
import type { MemoryResult } from "../memories/results";
import type { SearchRow } from "./merge";

/** The screens Search opens: a message's chat, and a memory's sources. */
type SearchTarget =
  | {
      pathname: "/chats/[chatKey]";
      params: { chatKey: string; network: SourceNetwork };
    }
  | {
      pathname: "/memories/sources";
      params: { memoryId: string; owner?: string };
    };

/** What Search asks of the router; the screen passes the app's. */
type SearchRouter = {
  readonly back: () => void;
  readonly push: (target: r<SearchTarget>) => void;
  readonly dismissTo: (target: r<SearchTarget>) => void;
};

/** The native search bar, which owns the keyboard while Search is open. */
type SearchBarHandle = { readonly blur: () => void };

/**
 * Where Search's controls lead: back, a message's chat, a memory's sources.
 * Leaving for another screen takes the keyboard off the search bar first: the
 * bar owns it (the system, not an input of ours, so `Keyboard.dismiss` cannot
 * reach it), and a form sheet does not dismiss it, so it would cover the
 * memory's messages over the Sources sheet.
 */
export function searchNavigation(
  router: r<SearchRouter>,
  bar: r<SearchBarHandle>,
  scoped: boolean,
) {
  return {
    close: () => router.back(),
    openMessage: (row: r<SearchRow>) => {
      const target = {
        pathname: "/chats/[chatKey]",
        params: { chatKey: row.match.chatKey, network: row.network },
      } as const;
      bar.blur();
      // A search of one chat returns to that chat; a search of every chat opens it above the results.
      if (scoped) router.dismissTo(target);
      else router.push(target);
    },
    openSources: (memory: r<MemoryResult>) => {
      bar.blur();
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
