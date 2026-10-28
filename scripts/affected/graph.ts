import { definersOf, resolveBarrel, type Barrels } from "./barrel.js";
import { makeResolver, type Resolver } from "./resolve.js";
import { scanSource, type Scan } from "./scan.js";

/** The repo's load graph, kept reversed: for a file, who loads it. */
export interface Graph {
  /** Every file of the repo that is not a document. */
  files: ReadonlySet<string>;
  /** File to the files that import it, or name it as a path a test helper turns into a module path. */
  loadedBy: ReadonlyMap<string, ReadonlySet<string>>;
  /** File to the files that read it as text, by walking its folder (nothing they read is run, so this does not chain). */
  readBy: ReadonlyMap<string, ReadonlySet<string>>;
  /** Import path (without extension) that matched no file, to the files that import it: a deleted file's importers. */
  danglingBy: ReadonlyMap<string, ReadonlySet<string>>;
}

export const CODE = /\.(?:[cm]?[jt]s|[jt]sx)$/;

type Edges = Map<string, Set<string>>;

function link(edges: Edges, target: string, source: string): void {
  if (target === source) return;
  const sources = edges.get(target) ?? new Set<string>();
  sources.add(source);
  edges.set(target, sources);
}

/** Tests, test support and scripts name files in strings; the app's own code only imports them. */
function namesPaths(path: string): boolean {
  return path.startsWith("tests/") || path.startsWith("scripts/");
}

/**
 * The folders a test helper prepends to its argument: a template literal or string that ends in a slash and names a
 * folder (`messenger(\`src/ui/${path}\`)` gives `src/ui`), so `load("lists/FormRow.tsx")` resolves the same way.
 */
function helperBases(
  scans: ReadonlyMap<string, Scan>,
  resolver: r<Resolver>,
): string[] {
  const roots = ["", ...resolver.packageDirs];
  const found = new Set(roots);
  for (const [from, scan] of scans) {
    if (!from.startsWith("tests/")) continue;
    for (const text of [...scan.literals, ...scan.heads].filter((one) =>
      one.endsWith("/"),
    ))
      for (const directory of resolver.literal(from, text, roots, true)
        .directories)
        found.add(directory);
  }
  return [...found];
}

interface Builder {
  loadedBy: Edges;
  readBy: Edges;
  danglingBy: Edges;
  barrels: Barrels;
  /** Take every file a barrel passes through for an import of it, whichever names the import lists. */
  wholeBarrels: boolean;
  resolver: r<Resolver>;
  bases: readonly string[];
}

/** `from` loads `target` and the names it takes: through a barrel, the files that define them. */
function load(
  builder: r<Builder>,
  from: string,
  target: string,
  names: readonly string[] | "all",
): void {
  link(builder.loadedBy as Edges, target, from);
  const taken = builder.wholeBarrels ? "all" : names;
  for (const defined of definersOf(builder.barrels, target, taken))
    link(builder.loadedBy as Edges, defined, from);
}

function addLiterals(from: string, scan: r<Scan>, builder: r<Builder>): void {
  const { resolver } = builder;
  const own = namesPaths(from) ? builder.bases : [];
  const folders = new Set<string>();
  const anchors = new Set<string>();
  for (const text of scan.literals) {
    const hit = resolver.literal(from, text, own, false);
    for (const file of hit.files) load(builder, from, file, "all");
    for (const directory of hit.directories) folders.add(directory);
  }
  for (const text of scan.heads) {
    const hit = resolver.literal(from, text, own, false);
    for (const file of hit.files) load(builder, from, file, "all");
    for (const directory of hit.directories) anchors.add(directory);
  }
  if (!scan.walks || !from.startsWith("tests/")) return;
  // A test that lists folders reads them as text: the folders its strings name, and the words (`"src"`) under them
  // or under the folder a helper prepends. The folder a template starts with is only where the helper starts from.
  const roots = [...folders, ...anchors];
  for (const text of scan.literals)
    for (const directory of resolver.literal(from, text, roots, true)
      .directories)
      folders.add(directory);
  // The repo root is where paths start from, not a folder a file means to read whole.
  folders.delete("");
  for (const directory of folders)
    for (const file of resolver.filesUnder(directory))
      link(builder.readBy as Edges, file, from);
}

export function buildGraph(
  files: readonly string[],
  read: (path: string) => string,
  wholeBarrels = false,
): Graph {
  const resolver = makeResolver(files, read);
  const scans = new Map<string, Scan>(
    files
      .filter((path) => CODE.test(path))
      .map((path) => [path, scanSource(path, read(path))]),
  );
  const barrels = new Map<string, ReturnType<typeof resolveBarrel>>();
  for (const [from, scan] of scans) {
    if (scan.barrel === undefined) continue;
    barrels.set(
      from,
      resolveBarrel(scan.barrel, (specifier) => {
        const resolved = resolver.module(from, specifier);
        return resolved.kind === "file" ? resolved.path : undefined;
      }),
    );
  }
  const builder: Builder = {
    loadedBy: new Map(),
    readBy: new Map(),
    danglingBy: new Map(),
    barrels,
    wholeBarrels,
    resolver,
    bases: helperBases(scans, resolver),
  };
  for (const [from, scan] of scans) {
    for (const { specifier, names } of scan.imports) {
      const resolved = resolver.module(from, specifier);
      if (resolved.kind === "file") load(builder, from, resolved.path, names);
      else if (resolved.kind === "dangling")
        link(builder.danglingBy, resolved.stem, from);
    }
    addLiterals(from, scan, builder);
  }
  return {
    files: new Set(files),
    loadedBy: builder.loadedBy,
    readBy: builder.readBy,
    danglingBy: builder.danglingBy,
  };
}
