import type { ReactNode } from "react";
import {
  Button,
  SendAttachment,
  SendRow,
  type PhotoFrame,
  type SendOutcome,
} from "../../../ui";
import { MARK_TEXT, type SendMark, type SendRow as Send } from "../sends";
import { Bubble } from "./Bubble";

export type SendRowsProps = {
  /** Oldest first, below the timeline's newest message. */
  rows: readonly Send[];
  hasOlder: boolean;
  onLoadOlder: () => void;
  /** Sends the draft again. */
  onRetry: () => void;
};

/** The glyph a send's attachment is named with. */
function attachmentIcon(label: string) {
  if (label.startsWith("Photo")) return "photo" as const;
  return label.startsWith("Location")
    ? ("location" as const)
    : ("document" as const);
}

function failed(mark: SendMark): boolean {
  return mark === "not_sent" || mark === "failed";
}

/** How a send stands, under its bubble; null when it went as planned. */
function outcomeOf(row: r<Send>, onRetry: () => void): SendOutcome | null {
  const failure = failed(row.mark);
  if (!failure && row.mark !== "unconfirmed") return null;
  return {
    text:
      row.mark === "not_sent" && row.retry ? "Not sent ·" : MARK_TEXT[row.mark],
    failure,
    ...(row.retry
      ? {
          retry: {
            label: "Retry",
            accessibilityLabel: `Retry sending: ${row.bubble.text ?? row.attachment ?? "message"}`,
            onPress: onRetry,
          },
        }
      : {}),
  };
}

/** One send the chat does not show yet: the user's bubble, how it stands, and what it carries. */
function Row(props: r<{ row: Send; onRetry: () => void }>) {
  const { row } = props;
  const label = row.attachment;
  const media: ((frame: r<PhotoFrame>) => ReactNode) | null =
    label === null
      ? null
      : () => <SendAttachment icon={attachmentIcon(label)} label={label} />;
  return (
    <SendRow
      gap={row.gap}
      failed={failed(row.mark)}
      outcome={outcomeOf(row, props.onRetry)}
      bubble={<Bubble view={row.bubble} media={media} sparkle={null} />}
    />
  );
}

/**
 * Sends the source has not echoed into the chat yet, as the user's bubbles
 * with how each stands (U05): sending, sent, not sent with Retry, or
 * couldn't send.
 */
export function SendRows(props: r<SendRowsProps>) {
  if (props.rows.length === 0 && !props.hasOlder) return null;
  return (
    <>
      {props.hasOlder && (
        <Button
          label="Older sent messages"
          emphasis="tertiary"
          onPress={props.onLoadOlder}
          layout={{ align: "center" }}
        />
      )}
      {props.rows.map((row: r<Send>) => (
        <Row key={row.key} row={row} onRetry={props.onRetry} />
      ))}
    </>
  );
}
