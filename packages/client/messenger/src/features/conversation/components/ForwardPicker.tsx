import { INDEX_LETTERS } from "../../groups/chooser";
import {
  ScreenHeader,
  SelectableList,
  type ListStatusProps,
  type SelectableListProps,
} from "../../../ui";

type ForwardPickerProps = {
  /** The chats to pick from, already narrowed by the search. */
  items: SelectableListProps["items"];
  /** The chat picked, while it is being confirmed and sent; none otherwise. */
  selected: readonly string[];
  /** Why the message cannot go yet, above the search; the chats are off until it can. */
  note?: string;
  /** What the person searched. */
  query: string;
  onQuery: (query: string) => void;
  status?: ListStatusProps;
  onPick: (key: string) => void;
  /** The end of the chats came into view: read the next page. */
  onEndReached?: () => void;
  /** No chat can be picked now: the message is not ready, or one is being sent. */
  disabled: boolean;
  /** The photo of a chat by its key, read as its row draws (the chat's own picture, as Chats shows it, AD5-7). */
  usePhoto?: SelectableListProps["usePhoto"];
};

/**
 * Forward To (ui.md 3.3): the chats to send one message to, as the kit's
 * picker with a single choice (C130: one chat at a time, so a radio), listed
 * as Choose Chats lists its chats: under their letters, with the A–Z index
 * (R3-20, AD1-19). The bar carries the title and the content starts below
 * it; the search is the field at the top (R3-19), then the chats, then what
 * the list is doing. A tap on a chat is the pick; the screen confirms it.
 */
export function ForwardPicker(props: r<ForwardPickerProps>) {
  return (
    <>
      <ScreenHeader title="Forward To" display="inline" opaque />
      <SelectableList
        items={props.items}
        selected={props.selected}
        onChange={(next: readonly string[]) => {
          const [key] = next;
          if (key !== undefined) props.onPick(key);
        }}
        max={1}
        index={INDEX_LETTERS}
        disabled={props.disabled}
        {...(props.usePhoto === undefined ? {} : { usePhoto: props.usePhoto })}
        search={{
          value: props.query,
          onChange: props.onQuery,
          placeholder: "Search chats",
        }}
        {...(props.note === undefined ? {} : { help: props.note })}
        {...(props.status === undefined ? {} : { status: props.status })}
        {...(props.onEndReached === undefined
          ? {}
          : { onEndReached: props.onEndReached })}
      />
    </>
  );
}
