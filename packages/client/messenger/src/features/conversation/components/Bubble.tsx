import { useMemo, type ReactNode } from "react";
import {
  Bubble as BubbleSurface,
  type BubbleAction,
  type PhotoFrame,
} from "../../../ui";
import type { BubbleView } from "../bubble-view";
import {
  linkLabel,
  linksOf,
  messageParts,
  type LinkTarget,
  type TextPart,
} from "../message-links";
import { openMessageLink } from "../open-link";
import { MessageText } from "./MessageText";

export type BubbleProps = {
  view: BubbleView;
  /** The attachment's view, given the frame it fills; null for a message without one. */
  media: ((frame: r<PhotoFrame>) => ReactNode) | null;
  /** The memory sparkle, drawn at the bubble's top-right; null when the message has none. */
  sparkle: ReactNode;
  /** The memories were still being read when the bubble was first drawn: a sparkle that shows now fades in (V9). */
  sparkleLate?: boolean;
  /**
   * A long press asks for the message's options (Android's selection mode; on
   * iOS the context menu around the bubble owns the long press); a send not
   * yet in the chat has none.
   */
  onLongPress?: () => void;
  /** The bubble's width in points (`bubbleBudget`), for a bubble inside a native view. */
  width?: number;
  /** The bubble is the top of its inline group (C137): it takes the group's width. */
  grouped?: boolean;
  /**
   * The reply sheet is up for this message, which the timeline holds just over
   * the sheet (DR-17): a tap on it (`onPress`) shrinks the sheet back.
   */
  onPress?: () => void;
};

/** The names of the screen-reader actions that open the message's links: "link-0", "link-1". */
const LINK_ACTION = /^link-(\d+)$/u;

type Link = Extract<TextPart, { kind: "link" }>;

/**
 * A message's words as pieces, links among them. A removed message's text is
 * the notice, not the message, so it has no links.
 */
function partsOf(
  view: r<Pick<BubbleView, "text" | "removed" | "sentAt">>,
): readonly TextPart[] | null {
  if (view.text === null) return null;
  return view.removed
    ? [{ kind: "text", text: view.text }]
    : messageParts(view.text, view.sentAt);
}

/** The words' tone: the opposite neutral on the user's accent, the secondary label for a removed message. */
function toneOf(view: r<BubbleView>): "default" | "onMine" | "secondary" {
  if (view.removed) return "secondary";
  return view.mine ? "onMine" : "default";
}

/** What a screen reader can do with the bubble's links: open each. */
function actionsOf(links: readonly r<Link>[]): readonly BubbleAction[] {
  return links.map((link: r<Link>, index: number) => ({
    name: `link-${String(index)}`,
    label: linkLabel(link),
  }));
}

/** Opens the link a screen-reader action names. */
function runner(links: readonly r<Link>[]) {
  return (name: string) => {
    const index = LINK_ACTION.exec(name)?.[1];
    const link = index === undefined ? undefined : links[Number(index)];
    if (link !== undefined) void openMessageLink(link.target);
  };
}

/**
 * One message's bubble (ui.md 3.2), drawn by the kit's `Bubble`: the message's
 * words with their links tappable (links, phone numbers, email addresses and
 * dates open in the system's own app), the attachment, the sparkle, and what a
 * long press and a screen reader can do with it.
 */
export function Bubble(props: r<BubbleProps>) {
  const { view } = props;
  // The text is read for links when it changes, not each time the row draws.
  const parts = useMemo(
    () => partsOf(view),
    [view.text, view.removed, view.sentAt],
  );
  const links = linksOf(parts ?? []);
  return (
    <BubbleSurface
      view={view}
      words={
        parts === null
          ? null
          : (
              onLongPress: (() => void) | undefined,
              tail: r<ReactNode> | null,
            ) => (
              <MessageText
                parts={parts}
                tone={toneOf(view)}
                onOpen={(target: r<LinkTarget>) => void openMessageLink(target)}
                {...(onLongPress === undefined ? {} : { onLongPress })}
                {...(tail === null ? {} : { tail: tail as ReactNode })}
              />
            )
      }
      media={props.media}
      sparkle={props.sparkle}
      {...(props.sparkleLate === true ? { sparkleLate: true } : {})}
      actions={actionsOf(links)}
      onAction={runner(links)}
      {...(props.onLongPress === undefined
        ? {}
        : {
            onLongPress: { run: props.onLongPress, label: "Message options" },
          })}
      {...(props.width === undefined ? {} : { width: props.width })}
      {...(props.grouped === undefined ? {} : { grouped: props.grouped })}
      {...(props.onPress === undefined
        ? {}
        : {
            onPress: {
              run: props.onPress,
              hint: "Hides the reply suggestions",
            },
          })}
    />
  );
}
