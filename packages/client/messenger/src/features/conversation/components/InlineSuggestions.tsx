import { useContext } from "react";
import { useSuggestionSlot, type SuggestionScope } from "../../suggestions/api";
import type { SuggestionTarget } from "../../suggestions/requests";
import { ComposerTextContext } from "../composer-text";
import type { RepliedRow } from "../replied";
import type { ReplySheet } from "../reply-sheet";
import { SuggestionCard } from "./SuggestionCard";

export type InlineSuggestionsProps = {
  scope: SuggestionScope;
  target: SuggestionTarget;
  replied: RepliedRow | null;
  indent: number;
  /** Fills the composer with an option; it never sends (C104). */
  onPick: (text: string) => void;
  replySheet: ReplySheet;
};

/**
 * The inline suggestion card of one replyable message in a paid group, read
 * for the group (P3-06). It is hidden while the reply sheet is open for its
 * message.
 */
export function InlineSuggestions(props: r<InlineSuggestionsProps>) {
  const slot = useSuggestionSlot(props.scope, props.target);
  const composerText = useContext(ComposerTextContext);
  if (props.replySheet.target?.targetKey === props.target.targetKey)
    return null;
  const { view } = slot;
  return (
    <SuggestionCard
      replied={props.replied}
      view={view}
      picked={view.kind === "options" && composerText === view.options[0]}
      indent={props.indent}
      onPick={props.onPick}
      onMore={() => props.replySheet.open(props.target)}
      onRetry={slot.retry}
    />
  );
}
