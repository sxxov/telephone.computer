import type { ReadonlyDeep, WritableDeep } from "type-fest";

declare const mutabilityMarker: unique symbol;
type Mark = { readonly [mutabilityMarker]?: never };

declare global {
  type r<T> = ReadonlyDeep<T> & Mark;
  type re<T> = Readonly<T> & Mark;
  type wr<T> = T & Mark;
  namespace wr {
    /**
     * Attempts to forcefully make mutable, objects marked with {@linkcode r}
     *
     * @deprecated This is inherently unsafe & should be used with caution.
     *   You are possibly messing with internals, & you should treat this as
     *   a form of reflection
     */
    type unsafe<T> = T extends r<infer U> ? U : WritableDeep<T>;
  }
}
