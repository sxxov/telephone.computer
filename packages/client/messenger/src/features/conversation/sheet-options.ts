import type { SuggestionOption } from "../suggestions/requests";
import type { SlotView } from "../suggestions/slot";

/** How many suggestions the sheet lists (C104's common set is three). */
const SHOWN = 3;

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
