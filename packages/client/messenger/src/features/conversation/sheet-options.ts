import { TRY_AGAIN } from "../../lib/copy";
import type { SuggestionStatus } from "../../ui/domain/conversation/suggestionTypes";
import type { SuggestionOption } from "../suggestions/requests";
import { slotStatusText, type SlotView } from "../suggestions/slot";

/** How many suggestions the sheet lists (C104's common set is three). */
export const SHOWN = 3;

/**
 * The sheet's suggestions, top to bottom: the answer to the person's ask
 * first, when there is one (it has no memories to name), then the Space's
 * common options, three in all.
 */
export function sheetOptions(
  answer: string | null,
  view: r<SlotView>,
): readonly SuggestionOption[] {
  const common = view.kind === "options" ? view.options : [];
  const asked: readonly SuggestionOption[] =
    answer === null
      ? []
      : [{ text: answer, sources: { total: 0, memories: [] } }];
  return [
    ...asked,
    ...common.filter((option: r<SuggestionOption>) => option.text !== answer),
  ].slice(0, SHOWN);
}

/**
 * What stands in for the suggestions while there are none: the slot's state
 * in words, with Try again where it can help; null when there is nothing to
 * say (options to show, or a reply kind a newer API added).
 */
export function slotStatus(
  view: r<SlotView>,
  onRetry: () => void,
): SuggestionStatus | null {
  if (view.kind === "options" || view.kind === "neutral") return null;
  const retry = view.kind === "unavailable" && view.retry;
  return {
    text: slotStatusText(view),
    ...(retry ? { retry: { label: TRY_AGAIN, onPress: onRetry } } : {}),
  };
}
