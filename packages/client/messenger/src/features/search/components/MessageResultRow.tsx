import {
  chatNameParts,
  formatTimeOrDay,
  networkLabel,
  type NameParts,
} from "../../../lib";
import { Row, type RowProps } from "../../../ui";
import { chatAvatarData, useChatPhoto } from "../../chats/avatar";
import { messageText } from "../../chats/format";
import type { SearchRow } from "../merge";
import { useResultSender, type ResultSender } from "../sender";
import { snippetParts } from "../snippet";

export type MessageResultRowProps = {
  row: SearchRow;
  /** The words searched for, marked in the snippet. */
  query: string;
  /** The time the row is drawn at, for its time label. */
  now: number;
  segment: RowProps["segment"];
  onOpen: (row: r<SearchRow>) => void;
  /** The sender leads the row, in the chat's place: a group chat's own search (AD5-7), where the chat is known. */
  by?: ResultSender;
};

/**
 * The name that leads a result, in its two roles as Chats sets it: the sender's when one leads, else the chat's title
 * from the match with the note its own summary has when the chat is listed.
 */
function leadingName(props: r<MessageResultRowProps>): NameParts {
  const { match } = props.row;
  return (
    props.by?.name ??
    chatNameParts({
      title: match.title,
      conversationId: match.conversationId,
      titleNote: props.row.chat?.summary.titleNote ?? null,
    })
  );
}

/**
 * One matching message in Search (ui.md 3.6): a row at the chat density, its
 * chat's avatar with the network at the corner, the chat's name, when it was
 * sent, and a one-line snippet with the searched words marked. It opens the
 * chat.
 */
export function MessageResultRow(props: r<MessageResultRowProps>) {
  const { match, network } = props.row;
  const name = leadingName(props);
  // The whole name, for the monogram (initials read the note's letter too) and for a screen reader.
  const chat =
    name.note === undefined ? name.main : `${name.main} ${name.note}`;
  // The chat's own picture, as Chats draws it, when the chat is among those the phone lists (AD5-7).
  const photo = useChatPhoto(props.row.chat);
  const shape =
    props.row.chat === undefined ? undefined : chatAvatarData(props.row.chat);
  const sent = formatTimeOrDay(match.event.sentAt, { now: props.now });
  const text = messageText(match.event);
  return (
    <Row
      density="chat"
      title={name.main}
      {...(name.note === undefined ? {} : { titleNote: name.note })}
      lines={1}
      leading={
        props.by === undefined
          ? {
              kind: "avatar",
              name: chat,
              badge: network,
              ...(shape?.kind === "group" ? { group: true } : {}),
              ...photo,
            }
          : {
              kind: "avatar",
              name: chat,
              ...(props.by.photo === undefined
                ? {}
                : { photo: props.by.photo }),
              ...(props.by.onPhotoError === undefined
                ? {}
                : { onPhotoError: props.by.onPhotoError }),
            }
      }
      subtitle={snippetParts(text, props.query).map(
        (part: r<{ text: string; match: boolean }>) => ({
          text: part.text,
          marked: part.match,
        }),
      )}
      {...(sent === "" ? {} : { meta: { time: sent } })}
      {...(props.segment === undefined ? {} : { segment: props.segment })}
      accessibilityLabel={`${chat}${props.by === undefined ? `, ${networkLabel(network)}` : ""}${sent === "" ? "" : `, ${sent}`}. ${text}`}
      onPress={() => props.onOpen(props.row)}
    />
  );
}

/** A matching message in a group chat's own search: its sender's name and avatar lead the row, not the chat's (AD5-7). */
export function SenderResultRow(props: r<MessageResultRowProps>) {
  return <MessageResultRow {...props} by={useResultSender(props.row)} />;
}
