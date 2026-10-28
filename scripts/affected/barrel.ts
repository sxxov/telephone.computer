import type { Barrel } from "./scan.js";

/** A barrel with its modules resolved to files. */
export interface ResolvedBarrel {
  names: Map<string, { target: string; original: string }>;
  stars: string[];
}

export type Barrels = ReadonlyMap<string, ResolvedBarrel>;

/** Every file a barrel passes through, to any depth: what a whole-module import of it loads. */
function everything(
  barrels: r<Barrels>,
  file: string,
  seen: Set<string>,
): string[] {
  const barrel = barrels.get(file);
  if (barrel === undefined) return [file];
  if (seen.has(file)) return [];
  seen.add(file);
  const targets = [
    ...[...barrel.names.values()].map(({ target }) => target),
    ...barrel.stars,
  ];
  return targets.flatMap((target) => everything(barrels, target, seen));
}

/**
 * The files that define the names taken from a module: the module itself, or, through barrels, the files they
 * re-export the names from. A name no barrel lists, or `"all"`, takes everything the barrel passes through.
 */
export function definersOf(
  barrels: r<Barrels>,
  file: string,
  names: readonly string[] | "all",
): string[] {
  if (!barrels.has(file)) return [file];
  if (names === "all") return everything(barrels, file, new Set());
  const found = names.flatMap((name) =>
    definersOfName(barrels, file, name, new Set()),
  );
  return found.length > 0 ? found : everything(barrels, file, new Set());
}

function definersOfName(
  barrels: r<Barrels>,
  file: string,
  name: string,
  seen: Set<string>,
): string[] {
  const barrel = barrels.get(file);
  if (barrel === undefined) return [file];
  const key = `${file}\0${name}`;
  if (seen.has(key)) return [];
  seen.add(key);
  const own = barrel.names.get(name);
  if (own !== undefined)
    return own.original === "*"
      ? everything(barrels, own.target, new Set())
      : definersOfName(barrels, own.target, own.original, seen);
  return barrel.stars.flatMap((star) =>
    definersOfName(barrels, star, name, seen),
  );
}

export function resolveBarrel(
  barrel: r<Barrel>,
  resolve: (specifier: string) => string | undefined,
): ResolvedBarrel {
  const names = new Map<string, { target: string; original: string }>();
  for (const [name, entry] of barrel.names) {
    const target = resolve(entry.specifier);
    if (target !== undefined)
      names.set(name, { target, original: entry.original });
  }
  return {
    names,
    stars: barrel.stars.flatMap((star) => resolve(star) ?? []),
  };
}
