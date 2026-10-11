import { AppError } from "@server/common/platform/errors";

export type Metadata = Record<string, unknown>;

export function record(value: unknown): value is Metadata {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function metadata(text: string | undefined): unknown {
  if (text === undefined) return undefined;
  try {
    return JSON.parse(text);
  } catch (error) {
    if (error instanceof SyntaxError) return undefined;
    throw new AppError("guard_metadata_parse_failed", { cause: error });
  }
}

export function ratchet(
  text: string | undefined,
): Map<string, string[]> | undefined {
  const value = metadata(text);
  if (
    !record(value) ||
    Object.keys(value).some((key) => key !== "shape" && key !== "safety") ||
    !Array.isArray(value.shape) ||
    !record(value.safety)
  )
    return undefined;
  const entries = new Map<string, string[]>();
  const buckets: [string, unknown][] = [
    ["shape", value.shape],
    ...Object.entries(value.safety).map(([rule, paths]): [string, unknown] => [
      `safety:${rule}`,
      paths,
    ]),
  ];
  for (const [name, paths] of buckets) {
    if (
      !Array.isArray(paths) ||
      !paths.every(
        (path): path is string => typeof path === "string" && path.length > 0,
      )
    )
      return undefined;
    entries.set(name, paths);
  }
  return entries;
}

export function assertionBaseline(
  text: string | undefined,
  renames: ReadonlyMap<string, string> = new Map(),
): Map<string, number> | undefined {
  if (text === undefined) return new Map<string, number>();
  const value = metadata(text);
  if (!record(value)) return undefined;
  const entries = new Map<string, number>();
  for (const [path, count] of Object.entries(value)) {
    if (
      !/^packages\/client\/messenger\/src\/.+\.tsx?$/.test(
        renames.get(path) ?? path,
      ) ||
      typeof count !== "number" ||
      !Number.isSafeInteger(count) ||
      count < 0
    )
      return undefined;
    entries.set(path, count);
  }
  return entries;
}
