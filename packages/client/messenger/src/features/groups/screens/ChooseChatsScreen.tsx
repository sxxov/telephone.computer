import { useMemo, useState } from "react";
import { ChooseChatsView } from "../components/flow/ChooseChatsView";
import { ChooserList } from "../components/flow/ChooserList";
import {
  ChooserEmpty,
  ReadingFooter,
  SelectAllRow,
} from "../components/flow/ChooserParts";
import { useFrameBottom } from "../components/flow/StepFrame";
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

/**
 * Step 1 of the new Space flow: choose the chats to share. The search is inline above the list (C137), where it is
 * found and where it covers nothing; the list narrows as the person types.
 */
export function ChooseChatsScreen() {
  const nav = useFlowNavigation("chats");
  const bottom = useFrameBottom();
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
    <>
      <ChooseChatsView
        onSearch={setQuery}
        pickedCount={draft.all ? null : draft.keys.size}
        picked={pickedRows(draft, chats.rows)}
        onRemove={toggle}
        selectAll={
          <SelectAllRow
            all={draft.all}
            onToggle={() => updateDraft(toggleAll)}
          />
        }
        list={(header) => (
          <ChooserList
            header={header}
            items={items}
            isSelected={(chatKey: string) => isPicked(draft, chatKey)}
            onToggle={toggle}
            empty={<ChooserEmpty reading={reading} query={query} />}
            footer={<ReadingFooter reading={reading} onRetry={chats.retry} />}
            bottomInset={bottom}
          />
        )}
        canContinue={canContinueFromChats(draft)}
        onContinue={nav.next}
      />
    </>
  );
}
