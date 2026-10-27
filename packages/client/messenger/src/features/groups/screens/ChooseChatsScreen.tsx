import { useMemo, useState } from "react";
import { ChooseChatsView } from "../components/flow/ChooseChatsView";
import {
  canContinueFromChats,
  pickedRows,
  togglePick,
  toggleAll,
} from "../draft";
import {
  chatSections,
  chooserChat,
  chooserChats,
  toggledKey,
} from "../chooser";
import { chatPhotos } from "../../chats/avatar";
import { useEveryChat } from "../hooks/useEveryChat";
import { useFlowNavigation } from "../hooks/useFlowNavigation";
import { updateDraft, useGroupDraft } from "../hooks/useGroupDraft";

/**
 * Step 1 of the new Space flow: choose the chats to share. The search narrows
 * the list as the person types; the picks stay in the strip whatever it
 * shows. Taking one chat off while Select All is on keeps the others (C55).
 */
export function ChooseChatsScreen() {
  const nav = useFlowNavigation("chats");
  const { chats, reading } = useEveryChat();
  const draft = useGroupDraft();
  const [query, setQuery] = useState("");
  const listed = useMemo(
    () => chooserChats(chatSections(chats.rows, query)),
    [chats.rows, query],
  );
  const loaded = useMemo(
    () => chats.rows.map((row) => row.chatKey),
    [chats.rows],
  );
  const picked = useMemo(
    () => pickedRows(draft, chats.rows).map(chooserChat),
    [draft, chats.rows],
  );
  const keys = picked.map((chat) => chat.key);
  const onPick = (next: readonly string[]) => {
    const key = toggledKey(keys, next);
    if (key !== null) updateDraft((now) => togglePick(now, key, loaded));
  };
  return (
    <ChooseChatsView
      chats={listed}
      picked={keys}
      pickedChats={picked}
      onPick={onPick}
      all={draft.all}
      onAll={() => updateDraft(toggleAll)}
      query={query}
      onSearch={setQuery}
      read={reading}
      usePhoto={chatPhotos(chats.rows, (row) => row.chatKey)}
      onRetry={chats.retry}
      canContinue={canContinueFromChats(draft)}
      onContinue={nav.next}
    />
  );
}
