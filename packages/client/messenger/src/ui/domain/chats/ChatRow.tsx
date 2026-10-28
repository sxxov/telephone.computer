import type { SourceNetwork } from "@common/contracts/source";
import { Row } from "../../lists/Row";
import type { RowLeading, RowSelection } from "../../lists/RowContent";
import type { Segment } from "../../primitives/vocabulary";

export type ChatRowProps = {
  /** The chat's name: a person's or a group's. */
  title: string;
  /** Quieter words after the name: a direct chat's own note ("~Ben"). */
  note?: string;
  /** The account the chat is on, when a network has several: after the note, shown whole or not at all (AD0-53). */
  account?: string;
  /** The newest message, as words. */
  preview?: string;
  /** Who sent the newest message, in a group chat: the preview starts with it. */
  sender?: string;
  /** When the newest message came, as words: "09:41", "Yesterday". */
  time?: string;
  /** Unread messages: the count at the row's end, and the time in the accent. */
  unread?: number;
  avatar: {
    name: string;
    /** The photo's file; the monogram until it is there. */
    photo?: string;
    /** It has a photo whose file is being read: no initials until it arrives. */
    photoPending?: boolean;
    /** The network the chat is on, at the avatar's corner. */
    badge?: SourceNetwork;
    /** A group chat takes the group's shape on Android. */
    kind?: "person" | "group";
    /** The photo could not be drawn: the chat's owner may read it again. */
    onPhotoError?: () => void;
  };
  selection?: RowSelection;
  segment?: Segment;
  onPress: () => void;
  /** What a screen reader says for the row; by default its name, preview and time. */
  accessibilityLabel?: string;
};

/** The row's leading avatar: the chat's, in the group's shape for a group chat. */
function avatarOf(avatar: r<ChatRowProps["avatar"]>): RowLeading {
  const { kind, ...rest } = avatar;
  return {
    kind: "avatar",
    ...rest,
    ...(kind === "group" ? { group: true } : {}),
  };
}

/**
 * A chat in a list (ui.md 3.1, 1.10): a `Row` at the chat density. The
 * avatar at the chat-row size with the network at its corner (a group's in
 * the group shape on Android), the name in the title's strong weight with
 * its note after it, the time on the name's line, the preview on one line
 * under it (a group's starting with its sender) and the unread count at its
 * end. One line of preview keeps every row the density's height.
 */
export function ChatRow(props: r<ChatRowProps>) {
  return (
    <Row
      density="chat"
      title={props.title}
      lines={1}
      leading={avatarOf(props.avatar)}
      {...(props.note === undefined ? {} : { titleNote: props.note })}
      {...(props.account === undefined ? {} : { titleAccount: props.account })}
      {...(props.preview === undefined ? {} : { subtitle: props.preview })}
      {...(props.sender === undefined ? {} : { subtitleLead: props.sender })}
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
