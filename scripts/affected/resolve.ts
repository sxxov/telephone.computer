import { posix } from "node:path";
import { type } from "arktype";
import ts from "typescript";

/** Where an import specifier points. */
type Resolved =
  | { kind: "file"; path: string }
  | { kind: "external" }
  | { kind: "dangling"; stem: string };

export interface Resolver {
  /** Resolves an import specifier of `from` the way the repo's tsconfig paths, package names and relative paths do. */
  module(from: string, specifier: string): Resolved;
  /**
   * Resolves a string that a test helper may turn into a path (`"lists/FormRow.tsx"`), against the folder of `from`
   * and the given base folders. A plain word (no slash, no extension) counts only when `anyWord` is set.
   */
  literal(
    from: string,
    text: string,
    bases: readonly string[],
    anyWord: boolean,
  ): { files: string[]; directories: string[] };
  /** Every file under a directory, at any depth. */
  filesUnder(directory: string): readonly string[];
  /** The folders of the workspace packages. */
  packageDirs: readonly string[];
  isDirectory(path: string): boolean;
}

const EXTENSIONS = [".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".json"];
const Manifest = type({ "name?": "string", "exports?": "object" });
const Tsconfig = type({
  "compilerOptions?": {
    "baseUrl?": "string",
    "paths?": "Record<string, string[]>",
  },
});

interface Alias {
  directory: string;
  paths: [string, string[]][];
}
interface Package {
  name: string;
  directory: string;
  exports: [string, string][] | undefined;
}

function capture(pattern: string, value: string): string | undefined {
  const star = pattern.indexOf("*");
  if (star < 0) return pattern === value ? "" : undefined;
  const head = pattern.slice(0, star);
  const tail = pattern.slice(star + 1);
  const fits =
    value.startsWith(head) &&
    value.endsWith(tail) &&
    value.length >= head.length + tail.length;
  return fits
    ? value.slice(head.length, value.length - tail.length)
    : undefined;
}

function stemOf(path: string): string {
  return path.replace(/\.(?:[cm]?[jt]s|[jt]sx)$/, "");
}

function ancestors(path: string): string[] {
  const found: string[] = [""];
  const parts = path.split("/").slice(0, -1);
  for (let end = 1; end <= parts.length; end += 1)
    found.push(parts.slice(0, end).join("/"));
  return found;
}

function readAliases(
  files: readonly string[],
  read: (path: string) => string,
): Alias[] {
  const found: Alias[] = [];
  for (const file of files.filter((path) => path.endsWith("tsconfig.json"))) {
    const parsed = Tsconfig(
      ts.parseConfigFileTextToJson(file, read(file)).config,
    );
    if (parsed instanceof type.errors) continue;
    const options = parsed.compilerOptions;
    if (options?.paths === undefined) continue;
    const directory = posix.join(posix.dirname(file), options.baseUrl ?? ".");
    found.push({
      directory: directory === "." ? "" : directory,
      paths: Object.entries(options.paths),
    });
  }
  return found.sort((a, b) => b.directory.length - a.directory.length);
}

function readPackages(
  files: readonly string[],
  read: (path: string) => string,
): Package[] {
  const found: Package[] = [];
  for (const file of files.filter((path) => path.endsWith("/package.json"))) {
    const parsed = Manifest(JSON.parse(read(file)));
    if (parsed instanceof type.errors || parsed.name === undefined) continue;
    const exports =
      parsed.exports === undefined
        ? undefined
        : Object.entries(parsed.exports).flatMap(([key, value]) =>
            typeof value === "string" ? [[key, value] as [string, string]] : [],
          );
    found.push({ name: parsed.name, directory: posix.dirname(file), exports });
  }
  return found;
}

type Found = (path: string) => Resolved;

function viaAlias(
  aliases: readonly r<Alias>[],
  found: Found,
  from: string,
  specifier: string,
): Resolved | undefined {
  const alias = aliases.find(
    ({ directory }) => directory === "" || from.startsWith(`${directory}/`),
  );
  for (const [pattern, targets] of alias?.paths ?? []) {
    const star = capture(pattern, specifier);
    const target = targets[0];
    if (star !== undefined && target !== undefined)
      return found(
        posix.join(alias?.directory ?? "", target.replace("*", star)),
      );
  }
  return undefined;
}

function viaPackage(
  packages: readonly r<Package>[],
  found: Found,
  specifier: string,
): Resolved | undefined {
  const owner = packages
    .filter(
      ({ name }) => specifier === name || specifier.startsWith(`${name}/`),
    )
    .sort((a, b) => b.name.length - a.name.length)[0];
  if (owner === undefined) return undefined;
  const subpath = `.${specifier.slice(owner.name.length)}`;
  if (owner.exports === undefined)
    return found(posix.join(owner.directory, subpath));
  let best: { head: number; target: string } | undefined;
  for (const [pattern, target] of owner.exports) {
    const star = capture(pattern, subpath);
    const head = pattern.indexOf("*");
    if (star !== undefined && head >= (best?.head ?? -2))
      best = { head, target: target.replace("*", star) };
  }
  return best === undefined
    ? { kind: "dangling", stem: posix.join(owner.directory, stemOf(subpath)) }
    : found(posix.join(owner.directory, best.target));
}

export function makeResolver(
  files: readonly string[],
  read: (path: string) => string,
): Resolver {
  const present = new Set(files);
  const directories = new Set(files.flatMap(ancestors));
  const aliases = readAliases(files, read);
  const packages = readPackages(files, read);
  const under = new Map<string, readonly string[]>();

  const probe = (path: string, index = true): string | undefined => {
    if (present.has(path)) return path;
    const stem = path.replace(/\.[cm]?[jt]sx?$/, "");
    const bases = index ? [stem, `${path}/index`, `${stem}/index`] : [stem];
    for (const base of bases)
      for (const extension of EXTENSIONS)
        if (present.has(base + extension)) return base + extension;
    return undefined;
  };
  const found = (path: string): Resolved => {
    const file = probe(path);
    return file === undefined
      ? { kind: "dangling", stem: stemOf(path) }
      : { kind: "file", path: file };
  };
  return {
    packageDirs: packages.map(({ directory }) => directory),
    isDirectory: (path) => directories.has(path),
    filesUnder(directory) {
      const cached = under.get(directory);
      if (cached !== undefined) return cached;
      const prefix = directory === "" ? "" : `${directory}/`;
      const all = files.filter((path) => path.startsWith(prefix));
      under.set(directory, all);
      return all;
    },
    module(from, specifier) {
      if (specifier.startsWith("."))
        return found(posix.join(posix.dirname(from), specifier));
      return (
        viaAlias(aliases, found, from, specifier) ??
        viaPackage(packages, found, specifier) ?? { kind: "external" }
      );
    },
    literal(from, text, bases, anyWord) {
      const result: { files: string[]; directories: string[] } = {
        files: [],
        directories: [],
      };
      const pathLike = /^[\w@.\-/]+$/.test(text) && text.length > 1;
      const named = text.includes("/") || /\.\w{1,6}$/.test(text);
      if (!pathLike || !(named || anyWord)) return result;
      // A path that starts with a dot is relative to the file; any other may be relative to a folder a helper adds.
      const starts = text.startsWith(".") ? [] : bases;
      for (const base of [posix.dirname(from), ...starts]) {
        const joined = posix.normalize(posix.join(base, text));
        const path = joined.replace(/\/$/, "").replace(/^\.$/, "");
        if (path.startsWith("..")) continue;
        const file = present.has(path)
          ? path
          : text.includes("/")
            ? probe(path, false)
            : undefined;
        if (file !== undefined) result.files.push(file);
        else if (directories.has(path)) result.directories.push(path);
      }
      return result;
    },
  };
}
