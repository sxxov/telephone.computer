import { posix } from "node:path";

const located = /^(.*\/packages\/client\/messenger)\/((?:app|src)\/.*)$/;
const extension = /\.(?:[cm]?[jt]sx?)$/;

// Where a linted file sits inside the messenger package: its path from the
// package root and, for a feature file, the feature's folder name.
export function locate(filename) {
  const match = located.exec(filename.replaceAll("\\", "/"));
  if (match === null) return undefined;
  const feature = /^src\/features\/([^/]+)\//.exec(match[2]);
  return {
    root: match[1],
    local: match[2],
    area: match[2].startsWith("app/") ? "app" : "src",
    feature: feature === null ? undefined : feature[1],
  };
}

// The path of an import from the package root, without extension or a
// trailing `/index`; undefined for a package (bare) specifier.
export function resolveImport(file, source) {
  let target;
  if (source.startsWith("@/")) target = `src/${source.slice(2)}`;
  else if (source.startsWith(".")) {
    const from = posix.dirname(`/${file.local}`);
    target = posix.join(from, source).slice(1);
  } else return undefined;
  return posix
    .normalize(target)
    .replace(extension, "")
    .replace(/\/index$/, "");
}

// The text of a string literal or a template without expressions.
export function literalText(node) {
  if (node === null || node === undefined) return undefined;
  if (node.type === "Literal" && typeof node.value === "string")
    return node.value;
  if (node.type === "TemplateLiteral" && node.expressions.length === 0)
    return node.quasis[0].value.cooked;
  return undefined;
}

// The files the five UI rules hold to the kit: route files and the `.tsx`
// files of a feature's screens and components. Everything under `src/ui` is
// the kit itself and is out of scope.
export const uiScope = [
  "packages/client/messenger/app/**/*.{ts,tsx}",
  "packages/client/messenger/src/features/*/{screens,components}/**/*.tsx",
];

// The kit itself, which `ui/kit-values` holds to its theme.
export const kitScope = ["packages/client/messenger/src/ui/**/*.{ts,tsx}"];

// Where the kit's raw values belong: the theme, which names them with their
// reasons; the catalogue, whose pages hold sample data; and the artwork, whose
// numbers are its drawing's coordinates (illustrations and the apps' logos).
export const kitValueExempt = [
  "packages/client/messenger/src/ui/theme/**",
  "packages/client/messenger/src/ui/catalogue/**",
  "packages/client/messenger/src/ui/**/art/**",
];
