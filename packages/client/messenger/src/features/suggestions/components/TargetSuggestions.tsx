import { useSuggestionSlot, type SuggestionScope } from "../api";
import type { SuggestionTarget } from "../requests";
import { SuggestionOptions } from "./SuggestionOptions";

type TargetSuggestionsProps = {
  scope: SuggestionScope;
  target: SuggestionTarget;
  onPick: (text: string) => void;
  onRefine: () => void;
};

/** One replyable target's suggestion slot, read for the open paid group. */
export function TargetSuggestions(props: r<TargetSuggestionsProps>) {
  const slot = useSuggestionSlot(props.scope, props.target);
  return (
    <SuggestionOptions
      view={slot.view}
      onPick={props.onPick}
      onRetry={slot.retry}
      onRefine={props.onRefine}
    />
  );
}
