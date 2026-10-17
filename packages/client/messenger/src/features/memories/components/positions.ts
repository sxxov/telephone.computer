import type { CardRowPosition } from "../../../ui/components/cardRowPosition";

/** Where row `index` of `count` sits in a card of grouped rows. */
export function positionOf(index: number, count: number): CardRowPosition {
  if (count === 1) return "only";
  if (index === 0) return "first";
  return index === count - 1 ? "last" : "middle";
}
