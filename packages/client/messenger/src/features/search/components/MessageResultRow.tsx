import { chatTitle, formatTimeOrDay, networkLabel } from "../../../lib";
import { Row, type RowProps } from "../../../ui";
import { messageText } from "../../chats/format";
import type { SearchRow } from "../merge";
import { snippetParts } from "../snippet";

export type MessageResultRowProps = {
  row: SearchRow;
  /** The words searched for, marked in the snippet. */
  query: string;
  /** The time the row is drawn at, for its time label. */
  now: number;
  segment: RowProps["segment"];
  onOpen: (row: r<SearchRow>) => void;
};

/**
 * One matching message in Search (ui.md 3.6): a row at the chat density, its
 * chat's avatar with the network at the corner, the chat's name, when it was
 * sent, and a one-line snippet with the searched words marked. It opens the
 * chat.
 */
export function MessageResultRow(props: r<MessageResultRowProps>) {
  const { match, network } = props.row;
  const chat = chatTitle(match);
  const sent = formatTimeOrDay(match.event.sentAt, { now: props.now });
  const text = messageText(match.event);
  return (
    <Row
      density="chat"
      title={chat}
      lines={1}
      leading={{
        kind: "avatar",
        name: chat,
        seed: match.chatKey,
        badge: network,
      }}
      subtitle={snippetParts(text, props.query).map(
        (part: r<{ text: string; match: boolean }>) => ({
          text: part.text,
          marked: part.match,
        }),
      )}
      {...(sent === "" ? {} : { meta: { time: sent } })}
      {...(props.segment === undefined ? {} : { segment: props.segment })}
      accessibilityLabel={`${chat}, ${networkLabel(network)}${sent === "" ? "" : `, ${sent}`}. ${text}`}
      onPress={() => props.onOpen(props.row)}
    />
  );
}
