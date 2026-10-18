import { useContext, type ReactNode } from "react";
import { View } from "react-native";
import { quickSendable } from "../../composer/quick-send";
import { useSuggestionSlot, type SuggestionScope } from "../../suggestions/api";
import type { SuggestionTarget } from "../../suggestions/requests";
import { BUBBLE_WIDTH } from "../bubbles";
import { ComposerTextContext } from "../composer-text";
import type { RepliedRow } from "../replied";
import type { SheetOpener } from "../reply-sheet";
import { InlineGroup } from "./InlineGroup";

export type InlineSuggestionsProps = {
  /** The message's bubble, which the group holds at its top. */
  bubble: ReactNode;
  scope: SuggestionScope;
  target: SuggestionTarget;
  replied: RepliedRow | null;
  /** The chat sends from this app, so the first suggestion can be sent from its button. */
  sends: boolean;
  /** Fills the composer with a suggestion; it never sends (C104). */
  onFill: (text: string) => void;
  /** Sends a suggestion as a reply to the message, from its send button. */
  onSend: (text: string) => void;
  replySheet: SheetOpener;
};

/**
 * The inline group of one replyable message in a paid group, read for the
 * group (P3-06): the message and its suggestions as one surface. While the
 * reply sheet is up for the message, the sheet has taken it over and the
 * message's bubble stands alone; collapsing the sheet brings the group back.
 */
export function InlineSuggestions(props: r<InlineSuggestionsProps>) {
  const slot = useSuggestionSlot(props.scope, props.target);
  const composerText = useContext(ComposerTextContext);
  const { view } = slot;
  if (
    props.replySheet.expandedKey === props.target.targetKey ||
    (view.kind === "neutral" && props.replied === null)
  )
    // The bubble alone keeps a bubble's width; in the group it takes the group's.
    return <View style={{ maxWidth: BUBBLE_WIDTH }}>{props.bubble}</View>;
  const first = view.kind === "options" ? view.options[0]?.text : undefined;
  return (
    <InlineGroup
      bubble={props.bubble}
      replied={props.replied}
      view={view}
      canSend={quickSendable(props.sends, composerText, first)}
      onFill={props.onFill}
      onSend={props.onSend}
      onMore={() => props.replySheet.open(props.target)}
      onRetry={slot.retry}
    />
  );
}
