import { useMemo, useState } from "react";
import { ChooseChatsView } from "../components/flow/ChooseChatsView";
import {
  ChooserControls,
  ChooserList,
  ReadingFooter,
} from "../components/flow/ChooserParts";
import { useFrameInsets } from "../components/flow/StepFrame";
import {
  canContinueFromChats,
  isPicked,
  pickedRows,
  togglePick,
  toggleAll,
} from "../draft";
import { chatSections, chooserItems } from "../chooser";
import { useEveryChat } from "../hooks/useEveryChat";
import { useFlowNavigation } from "../hooks/useFlowNavigation";
import { updateDraft, useGroupDraft } from "../hooks/useGroupDraft";

/** What an empty list says: still reading, no match for the search, or no chats. */
function emptyText(reading: string, query: string): string {
  if (reading === "reading") return "Reading your chats…";
  return query.trim() === ""
    ? "No chats on this phone yet."
    : "No chats match your search.";
}

/** Step 1 of the new Space flow: choose the chats to share. */
export function ChooseChatsScreen() {
  const nav = useFlowNavigation("chats");
  const inset = useFrameInsets();
  const { chats, reading } = useEveryChat();
  const draft = useGroupDraft();
  const [query, setQuery] = useState("");
  const items = useMemo(
    () => chooserItems(chatSections(chats.rows, query)),
    [chats.rows, query],
  );
  const loaded = useMemo(
    () => chats.rows.map((row) => row.chatKey),
    [chats.rows],
  );
  const toggle = (row: { readonly chatKey: string }) =>
    updateDraft((now) => togglePick(now, row.chatKey, loaded));
  return (
    <ChooseChatsView
      picked={pickedRows(draft, chats.rows)}
      onRemove={toggle}
      list={
        <ChooserList
          header={
            <ChooserControls
              query={query}
              onQuery={setQuery}
              all={draft.all}
              onToggleAll={() => updateDraft(toggleAll)}
            />
          }
          items={items}
          isSelected={(chatKey: string) => isPicked(draft, chatKey)}
          onToggle={toggle}
          empty={emptyText(reading, query)}
          footer={<ReadingFooter reading={reading} onRetry={chats.retry} />}
          bottomInset={inset.bottom}
        />
      }
      canContinue={canContinueFromChats(draft)}
      onContinue={nav.next}
      onBack={nav.back}
    />
  );
}
