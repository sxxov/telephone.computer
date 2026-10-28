import { memo, useEffect, useState, type ReactElement } from "react";
import { ChatRow, Reveal } from "../../../ui";
import { useChatPhoto, type ChatPhoto } from "../avatar";
import {
  handoffFrom,
  heldRowData,
  isHeld,
  rowKey,
  type ChatsRow,
} from "../held-rows";
import { chatRowData, type ChatRowData } from "../row";

export type ChatItemProps = {
  row: ChatsRow;
  now: number;
  onOpen: (row: r<ChatsRow>) => void;
};

/** The kit's chat row for this data, its photo as the phone's read gave it. */
function chatRow(
  data: r<ChatRowData>,
  photo: r<ChatPhoto>,
  onPress: () => void,
): ReactElement {
  return (
    <ChatRow
      {...data}
      avatar={{ ...data.avatar, ...photo }}
      onPress={onPress}
    />
  );
}

/**
 * A kept row whose chat changed since the last run, replaced by the phone's own: the row that was drawn fades out over the new
 * one in place (the kit's `Reveal`: about 200 ms, no change of position or size). It is mounted showing the old row and
 * flipped on the next frame, so the fade starts from what was on screen.
 */
function Changed(props: r<{ from: ReactElement; to: ReactElement }>) {
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);
  return (
    <Reveal ready={ready} skeleton={props.from}>
      {props.to}
    </Reveal>
  );
}

/**
 * One chat of the list: the kit's chat row with the chat's photo, read from
 * its source once the list is still (a photo that fails to draw is read once
 * more), and the press that opens the chat. A row kept from the last run is
 * drawn the same way until the phone's own row replaces it in place: unchanged, it is the
 * same row with its photo arriving; changed, one cross-fade.
 */
function ChatItemRow(props: r<ChatItemProps>) {
  const photo = useChatPhoto(props.row);
  const data = isHeld(props.row)
    ? heldRowData(props.row, props.now)
    : chatRowData(props.row, props.now);
  // What the kept row said, held from its first frame with its chat's key (a recycled cell may be shown another chat later);
  // once the phone's own row arrives, whether it differs is decided once.
  const key = rowKey(props.row);
  const [kept] = useState(() => (isHeld(props.row) ? { key, data } : null));
  const [handoff, setHandoff] = useState<r<{
    key: string;
    from: r<ChatRowData> | null;
  }> | null>(null);
  if (kept?.key === key && handoff?.key !== key && !isHeld(props.row))
    setHandoff({ key, from: handoffFrom(kept.data, data) });
  const press = () => props.onOpen(props.row);
  const row = chatRow(data, photo, press);
  if (handoff?.key !== key || handoff.from === null) return row;
  return <Changed from={chatRow(handoff.from, {}, press)} to={row} />;
}

/**
 * Drawn again only when its chat, the minute or its press changes: a Chats render that changed none of them leaves
 * every row as it is (the screen drew 5 to 6 times after a tap, each time drawing every row new).
 */
export const ChatItem = memo(ChatItemRow);
