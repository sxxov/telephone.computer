import { useState } from "react";

/**
 * Which row draws over which while the reply sheet's rows change (UL-71-PUSH-2). A row that leaves keeps the style it had at its last
 * render and fades out where it stands, so its layer cannot follow the change it is leaving for. What can follow is the rows that stay:
 * every change of the rows' keys is one more generation, and a generation's layers are all above the one before, so a row that is
 * leaving is below every row that stays or comes in, whatever slot it fades in (the first row's leaving answer as much as the last
 * row's leaving option), in either direction of the step. Within a generation a row that stays is over a row that is coming in (the
 * newcomer waits for the step and enters under the rows that cross its slot), and an earlier row over a later one.
 */
export type RowOrder = {
  /** How many times the keys have changed since the rows first drew. */
  generation: number;
  keys: readonly string[];
  /** The keys the latest change brought in. */
  entering: ReadonlySet<string>;
};

/** The layers one generation owns: far more than the rows a sheet lists, so a generation never reaches the next one's. */
const GENERATION = 1000;
/** Where the rows that stay start in a generation, above the rows that come in. */
const STAYS = GENERATION / 2;

function sameKeys(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((key, at) => key === b[at]);
}

/** The order after the rows' keys are these: the same one while they are the same, the next generation when they change. */
function nextRowOrder(
  order: r<RowOrder>,
  keys: readonly string[],
): r<RowOrder> {
  if (sameKeys(order.keys, keys)) return order;
  const before = new Set(order.keys);
  return {
    generation: order.generation + 1,
    keys,
    entering: new Set(keys.filter((key) => !before.has(key))),
  };
}

/** The layer (zIndex) of the row with this key at this position. */
export function rowLayer(
  order: r<RowOrder>,
  key: string,
  index: number,
): number {
  const tier = order.entering.has(key) ? 0 : STAYS;
  return order.generation * GENERATION + tier + (STAYS - 1 - index);
}

/**
 * The rows' order for the keys they have now. The first render's rows are generation 0 and none of them enters (the sheet's own
 * opening draws whole); a later change moves to the next generation in the same render, so the layers the rows draw with already
 * say who stays.
 */
export function useRowOrder(keys: readonly string[]): r<RowOrder> {
  const [order, setOrder] = useState<r<RowOrder>>(() => ({
    generation: 0,
    keys,
    entering: new Set(),
  }));
  const next = nextRowOrder(order, keys);
  if (next !== order) setOrder(next);
  return next;
}
