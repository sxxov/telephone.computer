import type { ReactNode } from "react";
import {
  InlineSuggestions as SuggestionGroup,
  RepliedQuote,
  useBubbleWidth,
} from "../../../ui";
import { useSuggestionSlot, type SuggestionScope } from "../../suggestions/api";
import type {
  SuggestionOption,
  SuggestionTarget,
} from "../../suggestions/requests";
import type { RepliedRow } from "../replied";
import type { SheetOpener } from "../reply-sheet";
import { slotStatus } from "../sheet-options";

export type InlineSuggestionsProps = {
  /** The message's bubble, which the group holds at its top. */
  bubble: ReactNode;
  scope: SuggestionScope;
  target: SuggestionTarget;
  replied: RepliedRow | null;
  /** Fills the composer with a suggestion; it never sends (C104). */
  onFill: (text: string) => void;
  replySheet: SheetOpener;
  /** The group arrived after its message's bubble was drawn: it hugs that bubble's width, whatever it is (`groupLayout`). */
  fit?: boolean;
};

/**
 * The inline group of one replyable message in a paid group, read for the
 * group (P3-06): the message and its suggestions as one surface (the kit's
 * `InlineSuggestions`). Both the first suggestion's words and its "into the
 * input" glyph fill the composer (R3-27); sending stays the composer's. The
 * second does the same (OWN-5); the strip's Expand then opens the reply sheet
 * with every option. While the sheet is up for the message, the
 * sheet has taken it over and the bubble stands alone; collapsing the sheet
 * brings the group back.
 */
export function InlineSuggestions(props: r<InlineSuggestionsProps>) {
  const slot = useSuggestionSlot(props.scope, props.target);
  const { view } = slot;
  // Where the bubble is hosted natively (iOS) it takes the group's width, so its time ends on the cards' edge.
  const width = useBubbleWidth(false, true);
  const shown =
    props.replySheet.expandedKey !== props.target.targetKey &&
    (view.kind !== "neutral" || props.replied !== null);
  const options =
    view.kind === "options"
      ? view.options.map((option: r<SuggestionOption>) => option.text)
      : [];
  // Reading or preparing: the group holds its two rows at their final size as placeholders (OWN-6), not a line of words that the rows then replace.
  const waiting = view.kind === "loading" || view.kind === "generating";
  return (
    <SuggestionGroup
      bubble={props.bubble}
      shown={shown}
      {...(width === undefined || props.fit === true ? {} : { width })}
      fit={props.fit === true}
      replied={
        props.replied === null ? null : (
          <RepliedQuote name={props.replied.name} text={props.replied.text} />
        )
      }
      suggestions={options.slice(0, 2)}
      loading={waiting}
      status={waiting ? null : slotStatus(view, slot.retry)}
      onFill={(text: string) => {
        props.onFill(text);
        // The strip, with its Expand, is up for this message as soon as a suggestion is in the field (OWN-5).
        props.replySheet.select(props.target);
      }}
    />
  );
}
