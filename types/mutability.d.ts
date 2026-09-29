import type { ReadonlyDeep } from "type-fest";

declare const mutabilityMarker: unique symbol;
type Mark = { [mutabilityMarker]?: never };

declare global {
  type r<T> = ReadonlyDeep<T> & Mark;
  type re<T> = Readonly<T>;
  type wr<T> = T & Mark;
}
