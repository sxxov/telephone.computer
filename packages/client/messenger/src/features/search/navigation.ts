import type { SourceNetwork } from "@common/contracts/source";
import type { MemoryResult } from "../memories/results";
import { holdMemoryForSources } from "../memories/sources-seed";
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

/** The search field's handle (`useSearchHandle`), which owns the keyboard while search is active. */
type SearchFieldHandle = { readonly blur: () => void };

/**
 * Where Search's controls lead: back, a message's chat, a memory's sources.
 * Leaving for another screen takes the keyboard off the search field first:
 * on iOS the bar's field owns it (the system, not an input of ours, so
 * `Keyboard.dismiss` cannot reach it), and a form sheet does not dismiss it,
 * so it would cover the memory's messages over the Sources sheet.
 */
export function searchNavigation(
  router: r<SearchRouter>,
  bar: r<SearchFieldHandle>,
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
      // The sheet draws the memory Search holds at once and reads it by id behind it.
      holdMemoryForSources(memory);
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
