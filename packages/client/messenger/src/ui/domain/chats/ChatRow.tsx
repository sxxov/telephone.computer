import type { SourceNetwork } from "@common/contracts/source";
import { Row } from "../../lists/Row";
import type { RowSelection } from "../../lists/RowContent";
import type { Segment } from "../../primitives/vocabulary";

export type ChatRowProps = {
  title: string;
  /** The last message, as words. */
  preview?: string;
  /** When the last message came, as words: "09:41", "Yesterday". */
  time?: string;
  unread?: number;
  avatar: {
    name: string;
    seed?: string;
    photo?: string;
    badge?: SourceNetwork;
  };
  selection?: RowSelection;
  segment?: Segment;
  onPress: () => void;
  accessibilityLabel?: string;
};

/** A chat in a list: a Row with the chat density. Its shape is UL-20's to settle with the pilot. */
export function ChatRow(props: r<ChatRowProps>) {
  return (
    <Row
      density="chat"
      title={props.title}
      lines={2}
      leading={{ kind: "avatar", ...props.avatar }}
      {...(props.preview === undefined ? {} : { subtitle: props.preview })}
      meta={{
        ...(props.time === undefined ? {} : { time: props.time }),
        ...(props.unread === undefined ? {} : { badge: props.unread }),
      }}
      {...(props.selection === undefined ? {} : { selection: props.selection })}
      {...(props.segment === undefined ? {} : { segment: props.segment })}
      onPress={props.onPress}
      {...(props.accessibilityLabel === undefined
        ? {}
        : { accessibilityLabel: props.accessibilityLabel })}
    />
  );
}
