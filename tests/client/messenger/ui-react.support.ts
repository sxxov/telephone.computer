import { mock } from "bun:test";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

const anchor = fileURLToPath(
  new URL(
    "../../../packages/client/messenger/src/ui/primitives/Icon.tsx",
    import.meta.url,
  ),
);
const resolved = (specifier: string) =>
  realpathSync(Bun.resolveSync(specifier, anchor));

// The primitives are rendered by calling them (see `render`), so React's own
// hooks have nothing to run in. A few of them keep a ref or run an effect
// (a native alert shown from an effect, a symbol drawn to an image), so the
// hooks are stand-ins that keep their cells in a `Rig`: `draw` renders in a
// rig of its own, `mount` keeps one to render again and to run the effects.
const realReact = (await import(resolved("react"))) as Record<string, unknown>;

type EffectSlot = {
  deps?: readonly unknown[] | undefined;
  cleanup?: (() => void) | undefined;
};

/** What one component below the root keeps between renders. */
type Part = { cells: unknown[]; slots: EffectSlot[] };

/** What one mounted component keeps between renders: its hook cells and its effects. */
export type Rig = {
  cells: unknown[];
  slots: EffectSlot[];
  /** The components below the root, each with its own cells, found again by where it is in the tree. */
  parts: Map<string, Part>;
  /** The effects this render asked to run, in order, until `flush` runs them. */
  pending: (() => void)[];
  dirty: boolean;
  /** A render or its effects are running in it now. */
  running: boolean;
  cursor: number;
  effectCursor: number;
};

export function newRig(): Rig {
  return {
    cells: [],
    slots: [],
    parts: new Map(),
    pending: [],
    dirty: false,
    running: false,
    cursor: 0,
    effectCursor: 0,
  };
}

let rig: Rig = newRig();

function cellOf<T>(init: () => T): { value: T } {
  const index = rig.cursor++;
  rig.cells[index] ??= { value: init() };
  return rig.cells[index] as { value: T };
}

const useEffectHook = (
  run: () => void | (() => void),
  deps?: readonly unknown[],
) => {
  const slot = (rig.slots[rig.effectCursor++] ??= {});
  const changed =
    deps === undefined ||
    slot.deps === undefined ||
    deps.some((dep: unknown, at: number) => !Object.is(dep, slot.deps?.[at]));
  if (!changed) return;
  rig.pending.push(() => {
    slot.cleanup?.();
    const cleanup = run();
    slot.cleanup = typeof cleanup === "function" ? cleanup : undefined;
    slot.deps = deps;
  });
};

const fakeHooks = {
  useRef: <T>(initial: T) => cellOf(() => ({ current: initial })).value,
  useState: <T>(initial: T | (() => T)) => {
    const owner = rig;
    const cell = cellOf(() =>
      typeof initial === "function" ? (initial as () => T)() : initial,
    );
    // React keeps a state's setter the same function for the component's life, so an effect that
    // depends on it runs once; the rig keeps it in the next cell.
    const setter = cellOf(() => (next: T | ((previous: T) => T)) => {
      cell.value =
        typeof next === "function"
          ? (next as (previous: T) => T)(cell.value)
          : next;
      owner.dirty = true;
    });
    return [cell.value, setter.value] as const;
  },
  useEffect: useEffectHook,
  // The rig runs a layout effect with the others, after the render.
  useLayoutEffect: useEffectHook,
  // A stable id for the component's life, as React gives one.
  useId: () => cellOf(() => `:r${String(rig.cursor)}:`).value,
  useMemo: <T>(make: () => T) => make(),
  useCallback: <T>(callback: T) => callback,
  // The value the nearest provider being rendered gave (`render`), or the context's default.
  useContext: <T>(context: r<{ _currentValue: T }>) => context._currentValue,
};
await mock.module(resolved("react"), () => ({
  ...realReact,
  default: { ...(realReact.default as object), ...fakeHooks },
  ...fakeHooks,
}));

/** Runs `run` with the hooks reading and writing the cells of `own`. */
export function inRig<T>(own: wr<Rig>, run: () => T): T {
  const outer = rig;
  rig = own;
  own.running = true;
  try {
    return run();
  } finally {
    own.running = false;
    rig = outer;
  }
}

/**
 * Runs one component's own call, whose hooks read and write cells of their own, found again on the next render by the
 * component's place in the tree (as React keeps a component's state by its place): a sibling drawn before it that
 * changes how many hooks it has, such as a page that swaps its rows for its search results, then moves nothing of
 * the component's. Outside a rig it only runs.
 */
export function inPart<T>(place: string, run: () => T): T {
  const own = rig;
  if (!own.running) return run();
  const kept = {
    cells: own.cells,
    slots: own.slots,
    cursor: own.cursor,
    effectCursor: own.effectCursor,
  };
  let part = own.parts.get(place);
  if (part === undefined) {
    part = { cells: [], slots: [] };
    own.parts.set(place, part);
  }
  own.cells = part.cells;
  own.slots = part.slots;
  own.cursor = 0;
  own.effectCursor = 0;
  try {
    return run();
  } finally {
    Object.assign(own, kept);
  }
}

/** Every effect slot of a rig, the root's and the components'. */
export function allSlots(own: r<Rig>): readonly EffectSlot[] {
  return [
    own.slots,
    ...[...own.parts.values()].map((part: r<Part>) => part.slots),
  ].flat();
}
