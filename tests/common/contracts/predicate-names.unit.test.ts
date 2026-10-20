import { expect, test } from "bun:test";
import { type } from "arktype";

// ArkType compiles each narrow and morph callback into its checker under the callback's own function name, and a
// bundler chooses that name: a minifier gives `a`, `a1`, Fast Refresh `_c`, `_c2`. A callback that took another's
// name made the checker run the wrong predicate (DR-21: every memory answer failed to parse). The repo's patch of
// `@ark/util` (patches/) keeps every name one callback's.

/** A callback under the name a bundler could have given it. */
function named<Result>(
  name: string,
  callback: (text: string) => Result,
): (text: string) => Result {
  return Object.defineProperty(callback, "name", { value: name });
}

test("a callback named like the numbered repeat of another keeps its own predicate", () => {
  // `Repeat` twice registers the second as `Repeat1`; the third callback really is named `Repeat1`.
  const first = type("string").narrow(
    named("ft12Repeat", (text: string) => text === "first"),
  );
  const second = type("string").narrow(
    named("ft12Repeat", (text: string) => text === "second"),
  );
  const third = type("string").narrow(
    named("ft12Repeat1", (text: string) => text === "third"),
  );
  expect(
    [first, second, third].map((checker) => [
      checker.allows("first"),
      checker.allows("second"),
      checker.allows("third"),
    ]),
  ).toEqual([
    [true, false, false],
    [false, true, false],
    [false, false, true],
  ]);
});

test("a callback registered under a name a repeat would take later is skipped over, not replaced", () => {
  // The numbered name is taken first, then the base name is repeated into it.
  const numbered = type("string").narrow(
    named("ft12Early1", (text: string) => text === "numbered"),
  );
  const base = type("string").narrow(
    named("ft12Early", (text: string) => text === "base"),
  );
  const repeat = type("string").narrow(
    named("ft12Early", (text: string) => text === "repeat"),
  );
  const morph = type("string").pipe(
    named("ft12Early", (text: string) => text.toUpperCase()),
  );
  expect(
    [numbered, base, repeat].map((checker) => [
      checker.allows("numbered"),
      checker.allows("base"),
      checker.allows("repeat"),
    ]),
  ).toEqual([
    [true, false, false],
    [false, true, false],
    [false, false, true],
  ]);
  expect(morph.assert("morphed")).toBe("MORPHED");
});
