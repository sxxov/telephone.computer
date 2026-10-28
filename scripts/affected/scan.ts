import ts from "typescript";

/** One module a file loads, and the names it takes from it (all of them for `import()`, `require()` and `*`). */
interface Import {
  specifier: string;
  names: readonly string[] | "all";
}

/** A file that only re-exports (`export { A } from "./a"`): who defines a name is told by it, not run for it. */
export interface Barrel {
  /** Exported name to the module that exports it, under the name it has there (`*` for `export * as name`). */
  names: ReadonlyMap<string, { specifier: string; original: string }>;
  /** Modules re-exported whole (`export * from`). */
  stars: readonly string[];
}

/** What one source file says about the files it loads. */
export interface Scan {
  /** Static imports, re-exports, `import()` and `require()` with a string literal; none for a barrel. */
  imports: readonly Import[];
  barrel: Barrel | undefined;
  /** Every string literal: a helper may turn one into a module path. */
  literals: readonly string[];
  /** The fixed start of every template literal (`src/ui/` of `src/ui/${path}`): the folder a helper prepends. */
  heads: readonly string[];
  /** The file lists a directory (`readdir`, a `Glob`), so it reads whole folders as text. */
  walks: boolean;
}

// Calls and constructors that list a directory; a test using one reads source as text.
const WALKERS = new Set([
  "readdir",
  "readdirSync",
  "opendir",
  "opendirSync",
  "Glob",
  "scan",
  "scanSync",
  "glob",
  "globSync",
]);

const SCRIPT_KINDS = new Map<string, ts.ScriptKind>([
  [".tsx", ts.ScriptKind.TSX],
  [".jsx", ts.ScriptKind.JSX],
  [".js", ts.ScriptKind.JS],
  [".mjs", ts.ScriptKind.JS],
  [".cjs", ts.ScriptKind.JS],
]);

function calleeName(node: r<ts.CallExpression | ts.NewExpression>): string {
  const callee = node.expression;
  if (ts.isIdentifier(callee)) return callee.text;
  if (ts.isPropertyAccessExpression(callee)) return callee.name.text;
  return "";
}

function firstText(node: r<ts.CallExpression>): string | undefined {
  const first = node.arguments[0];
  return first && ts.isStringLiteralLike(first) ? first.text : undefined;
}

function importStatement(node: r<ts.ImportDeclaration>): Import | undefined {
  const clause = node.importClause;
  const from = node.moduleSpecifier;
  if (clause?.isTypeOnly || !ts.isStringLiteralLike(from)) return undefined;
  const specifier = from.text;
  const bindings = clause?.namedBindings;
  if (clause === undefined || bindings?.kind === ts.SyntaxKind.NamespaceImport)
    return { specifier, names: "all" };
  const names = clause.name === undefined ? [] : ["default"];
  if (bindings !== undefined)
    for (const element of bindings.elements)
      if (!element.isTypeOnly)
        names.push((element.propertyName ?? element.name).text);
  return names.length > 0 ? { specifier, names } : undefined;
}

function exportStatement(node: r<ts.ExportDeclaration>): Import | undefined {
  const from = node.moduleSpecifier;
  if (node.isTypeOnly || !from || !ts.isStringLiteralLike(from))
    return undefined;
  const specifier = from.text;
  const clause = node.exportClause;
  if (clause === undefined || clause.kind === ts.SyntaxKind.NamespaceExport)
    return { specifier, names: "all" };
  const names = clause.elements
    .filter((element) => !element.isTypeOnly)
    .map((element) => (element.propertyName ?? element.name).text);
  return names.length > 0 ? { specifier, names } : undefined;
}

function callImport(node: r<ts.CallExpression>): Import | undefined {
  const loading =
    node.expression.kind === ts.SyntaxKind.ImportKeyword ||
    calleeName(node) === "require";
  const target = loading ? firstText(node) : undefined;
  return target === undefined ? undefined : { specifier: target, names: "all" };
}

interface Template {
  head: string;
  spans: { name: string | undefined; text: string }[];
}

function spell(
  template: r<Template>,
  constants: ReadonlyMap<string, string>,
): string | undefined {
  let text = template.head;
  for (const { name, text: after } of template.spans) {
    const value = name === undefined ? undefined : constants.get(name);
    if (value === undefined) return undefined;
    text += value + after;
  }
  return text;
}

function templateOf(node: r<ts.TemplateExpression>): Template {
  return {
    head: node.head.text,
    spans: node.templateSpans.map((span) => ({
      name: ts.isIdentifier(span.expression) ? span.expression.text : undefined,
      text: span.literal.text,
    })),
  };
}

/** `const name = "text"`: the name and the text. */
function constantOf(
  node: r<ts.VariableDeclaration>,
): [string, string] | undefined {
  const value = node.initializer;
  if (!ts.isIdentifier(node.name) || !value) return undefined;
  return ts.isStringLiteralLike(value)
    ? [node.name.text, value.text]
    : undefined;
}

function barrelOf(source: r<ts.SourceFile>): Barrel | undefined {
  const names = new Map<string, { specifier: string; original: string }>();
  const stars: string[] = [];
  for (const statement of source.statements) {
    const from = ts.isExportDeclaration(statement)
      ? statement.moduleSpecifier
      : undefined;
    if (!ts.isExportDeclaration(statement) || !from) return undefined;
    if (!ts.isStringLiteralLike(from)) return undefined;
    if (statement.isTypeOnly) continue;
    const clause = statement.exportClause;
    if (clause === undefined) stars.push(from.text);
    else if (ts.isNamespaceExport(clause))
      names.set(clause.name.text, { specifier: from.text, original: "*" });
    else
      for (const element of clause.elements)
        if (!element.isTypeOnly)
          names.set(element.name.text, {
            specifier: from.text,
            original: (element.propertyName ?? element.name).text,
          });
  }
  return names.size + stars.length > 0 ? { names, stars } : undefined;
}

export function scanSource(path: string, text: string): Scan {
  const extension = /\.[a-z]+$/.exec(path)?.[0] ?? "";
  const source = ts.createSourceFile(
    path,
    text,
    ts.ScriptTarget.Latest,
    false,
    SCRIPT_KINDS.get(extension) ?? ts.ScriptKind.TS,
  );
  const barrel = barrelOf(source);
  const found: Import[] = [];
  const literals = new Set<string>();
  const heads = new Set<string>();
  const constants = new Map<string, string>();
  const templates: Template[] = [];
  let walks = false;
  const visit = (node: r<ts.Node>): void => {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      const one = barrel
        ? undefined
        : ts.isImportDeclaration(node)
          ? importStatement(node)
          : exportStatement(node);
      if (one !== undefined) found.push(one);
    } else if (ts.isCallExpression(node) || ts.isNewExpression(node)) {
      const one = ts.isCallExpression(node) ? callImport(node) : undefined;
      if (one !== undefined) found.push(one);
      walks ||= WALKERS.has(calleeName(node));
    } else if (ts.isStringLiteralLike(node)) {
      literals.add(node.text);
    } else if (ts.isTemplateExpression(node)) {
      heads.add(node.head.text);
      templates.push(templateOf(node));
    } else if (ts.isVariableDeclaration(node)) {
      const constant = constantOf(node);
      if (constant !== undefined) constants.set(...constant);
    }
    ts.forEachChild(node as ts.Node, visit);
  };
  visit(source);
  // A template whose variables are all string constants of the file (`${flow}/View.tsx`) is the path it spells.
  for (const template of templates) {
    const spelled = spell(template, constants);
    if (spelled !== undefined) literals.add(spelled);
  }
  return {
    imports: found,
    barrel,
    literals: [...literals],
    heads: [...heads],
    walks,
  };
}
