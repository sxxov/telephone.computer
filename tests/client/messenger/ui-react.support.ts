import { mock } from "bun:test";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

const anchor = fileURLToPath(
  new URL(
    "../../../packages/client/messenger/src/ui/components/Icon.tsx",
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

/** What one mounted component keeps between renders: its hook cells and its effects. */
export type Rig = {
  cells: unknown[];
  slots: EffectSlot[];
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
  useEffect: (run: () => void | (() => void), deps?: readonly unknown[]) => {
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
  },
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
