import ts from "typescript";

function syntax(path: string, text: string): ts.Node[] {
  const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true);
  const nodes: ts.Node[] = [source];
  for (const node of nodes)
    ts.forEachChild(node, (child) => {
      nodes.push(child);
    });
  return nodes;
}

function callImports(path: string, text: string): string[] {
  const imports: string[] = [];
  for (const node of syntax(path, text)) {
    if (!ts.isCallExpression(node)) continue;
    const first = node.arguments[0];
    const importing =
      node.expression.kind === ts.SyntaxKind.ImportKeyword ||
      (ts.isIdentifier(node.expression) && node.expression.text === "require");
    if (importing && first && ts.isStringLiteralLike(first))
      imports.push(first.text);
  }
  return imports;
}

export function importSpecifiers(path: string, text: string): string[] {
  const imports: string[] = [];
  for (const node of syntax(path, text)) {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      if (node.moduleSpecifier && ts.isStringLiteralLike(node.moduleSpecifier))
        imports.push(node.moduleSpecifier.text);
    } else if (
      ts.isImportTypeNode(node) &&
      ts.isLiteralTypeNode(node.argument) &&
      ts.isStringLiteralLike(node.argument.literal)
    ) {
      imports.push(node.argument.literal.text);
    } else if (
      ts.isExternalModuleReference(node) &&
      node.expression &&
      ts.isStringLiteralLike(node.expression)
    ) {
      imports.push(node.expression.text);
    }
  }
  return [...imports, ...callImports(path, text)];
}

export function importsDescribeLive(path: string, text: string): boolean {
  return syntax(path, text).some((node) => {
    if (!ts.isImportDeclaration(node) || node.importClause?.isTypeOnly)
      return false;
    const bindings = node.importClause?.namedBindings;
    return (
      !!bindings &&
      ts.isNamedImports(bindings) &&
      bindings.elements.some(
        (binding) =>
          !binding.isTypeOnly &&
          (binding.propertyName ?? binding.name).text === "describeLive",
      )
    );
  });
}

export function identifiers(path: string, text: string): string[] {
  return syntax(path, text).flatMap((node) =>
    ts.isIdentifier(node) ? [node.text] : [],
  );
}

function transparent(node: r<ts.Expression>): r<ts.Expression> {
  let current = node;
  while (
    ts.isParenthesizedExpression(current) ||
    ts.isNonNullExpression(current) ||
    ts.isAsExpression(current) ||
    ts.isTypeAssertionExpression(current) ||
    ts.isSatisfiesExpression(current)
  )
    current = current.expression;
  return current;
}

export function responseAssertionCount(path: string, text: string): number {
  let count = 0;
  for (const node of syntax(path, text)) {
    if (!ts.isCallExpression(node)) continue;
    const callee = transparent(node.expression);
    if (
      !ts.isPropertyAccessExpression(callee) ||
      callee.name.text !== "assert" ||
      !node.arguments[0]
    )
      continue;
    const first = transparent(node.arguments[0]);
    const name = ts.isIdentifier(first)
      ? first.text
      : ts.isPropertyAccessExpression(first)
        ? first.name.text
        : undefined;
    if (name === "response" || name === "payload") count++;
  }
  return count;
}

function helperRanges(
  path: string,
  text: string,
  name: string,
): { pos: number; end: number }[] {
  const ranges: { pos: number; end: number }[] = [];
  for (const node of syntax(path, text)) {
    if (ts.isFunctionDeclaration(node) && node.name?.text === name)
      ranges.push({ pos: node.pos, end: node.end });
    else if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.name.text === name &&
      node.initializer &&
      (ts.isArrowFunction(node.initializer) ||
        ts.isFunctionExpression(node.initializer))
    )
      ranges.push({ pos: node.initializer.pos, end: node.initializer.end });
  }
  return ranges;
}

function accessKeys(
  path: string,
  text: string,
): { keys: string[]; invalid: boolean } {
  const keys: string[] = [];
  let invalid = false;
  const requiredFunctions = helperRanges(path, text, "required");
  for (const node of syntax(path, text)) {
    if (
      !ts.isPropertyAccessExpression(node) &&
      !ts.isElementAccessExpression(node)
    )
      continue;
    const receiver = node.expression.getText();
    if (!["env", "process.env", "Bun.env"].includes(receiver)) continue;
    if (ts.isPropertyAccessExpression(node)) {
      keys.push(node.name.text);
      continue;
    }
    const key = node.argumentExpression;
    if (ts.isStringLiteralLike(key)) {
      keys.push(key.text);
      continue;
    }
    const helperRead =
      ts.isIdentifier(key) &&
      key.text === "name" &&
      requiredFunctions.some(
        (owner) => node.pos > owner.pos && node.end <= owner.end,
      );
    if (!helperRead) invalid = true;
  }
  return { keys, invalid };
}

function helperKeys(
  path: string,
  text: string,
): { keys: string[]; invalid: boolean } {
  const keys: string[] = [];
  let invalid = false;
  const nodes = syntax(path, text);
  const pathFunctions = helperRanges(path, text, "path");
  for (const node of nodes) {
    if (
      !ts.isCallExpression(node) ||
      !ts.isIdentifier(node.expression) ||
      !["required", "path"].includes(node.expression.text)
    )
      continue;
    const argument = node.arguments[0];
    if (argument && ts.isStringLiteralLike(argument)) {
      keys.push(argument.text);
      continue;
    }
    const forwarding =
      argument &&
      ts.isIdentifier(argument) &&
      argument.text === "name" &&
      pathFunctions.some(
        (owner) => node.pos > owner.pos && node.end <= owner.end,
      );
    if (!forwarding) invalid = true;
  }
  return { keys, invalid };
}

function schemaKeys(
  path: string,
  text: string,
): { keys: string[]; invalid: boolean } {
  const keys: string[] = [];
  let invalid = false;
  for (const node of syntax(path, text)) {
    if (
      !ts.isVariableDeclaration(node) ||
      !ts.isIdentifier(node.name) ||
      node.name.text !== "Env" ||
      !node.initializer ||
      !ts.isCallExpression(node.initializer)
    )
      continue;
    const definition = node.initializer.arguments[0];
    if (!definition || !ts.isObjectLiteralExpression(definition)) {
      invalid = true;
      continue;
    }
    for (const property of definition.properties) {
      if (
        ts.isPropertyAssignment(property) &&
        (ts.isIdentifier(property.name) ||
          ts.isStringLiteralLike(property.name))
      )
        keys.push(property.name.text.replace(/\?$/, ""));
      else invalid = true;
    }
  }
  return { keys, invalid };
}

export function environmentKeys(
  path: string,
  text: string,
): { keys: string[]; invalid: boolean } {
  const access = accessKeys(path, text);
  const helpers = path.startsWith("legacy/")
    ? helperKeys(path, text)
    : schemaKeys(path, text);
  return {
    keys: [...new Set([...access.keys, ...helpers.keys])],
    invalid: access.invalid || helpers.invalid,
  };
}
