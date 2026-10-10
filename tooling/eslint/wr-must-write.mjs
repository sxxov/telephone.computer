import { resolve } from "node:path";
import ts from "typescript";

const declarations = resolve(
  import.meta.dirname,
  "../../types/mutability.d.ts",
);
const transparentExpressions = new Set([
  "ChainExpression",
  "TSAsExpression",
  "TSSatisfiesExpression",
  "TSNonNullExpression",
  "TSParenthesizedExpression",
]);

class WriteAnalysis {
  constructor(context) {
    this.context = context;
    this.source = context.sourceCode;
    this.services = this.source.parserServices;
    this.checker = this.services.program.getTypeChecker();
  }

  symbolAt(node) {
    const symbol = this.checker.getSymbolAtLocation(node);
    return symbol && symbol.flags & ts.SymbolFlags.Alias
      ? this.checker.getAliasedSymbol(symbol)
      : symbol;
  }

  canonical(symbol) {
    return symbol?.declarations?.some(
      (node) =>
        node.getSourceFile().fileName === declarations &&
        ts.isTypeAliasDeclaration(node) &&
        ["r", "re", "wr"].includes(node.name.text),
    )
      ? symbol.name
      : undefined;
  }

  annotationIntents(node, bindings = new Map(), seen = new Set()) {
    if (!node) return new Set();
    if (
      ts.isTypeReferenceNode(node) &&
      bindings.has(this.symbolAt(node.typeName))
    ) {
      return this.annotationIntents(
        bindings.get(this.symbolAt(node.typeName)),
        bindings,
        seen,
      );
    }
    if (seen.has(node)) return new Set();
    const next = new Set(seen).add(node);
    if (ts.isParenthesizedTypeNode(node))
      return this.annotationIntents(node.type, bindings, next);
    if (ts.isUnionTypeNode(node) || ts.isIntersectionTypeNode(node)) {
      return new Set(
        node.types.flatMap((part) => [
          ...this.annotationIntents(part, bindings, next),
        ]),
      );
    }
    if (!ts.isTypeReferenceNode(node)) return new Set();
    return this.referenceIntents(node, bindings, next);
  }

  referenceIntents(node, bindings, seen) {
    const symbol = this.symbolAt(node.typeName);
    const wrapper = this.canonical(symbol);
    if (wrapper) return new Set(wrapper === "r" ? [] : [wrapper]);
    const alias = symbol?.declarations?.find(ts.isTypeAliasDeclaration);
    if (!alias) {
      const parameter = symbol?.declarations?.find(
        ts.isTypeParameterDeclaration,
      );
      return this.annotationIntents(parameter?.constraint, bindings, seen);
    }
    const substituted = new Map(bindings);
    alias.typeParameters?.forEach((parameter, index) => {
      substituted.set(
        this.symbolAt(parameter.name),
        node.typeArguments?.[index] ?? parameter.default,
      );
    });
    return this.annotationIntents(alias.type, substituted, seen);
  }

  typeIntents(type, seen = new Set()) {
    if (!type || seen.has(type)) return new Set();
    const next = new Set(seen).add(type);
    const wrapper = this.canonical(type.aliasSymbol);
    if (wrapper) return new Set(wrapper === "r" ? [] : [wrapper]);
    const alias = type.aliasSymbol?.declarations?.find(
      ts.isTypeAliasDeclaration,
    );
    if (alias) return this.annotationIntents(alias.type);
    if (type.isUnionOrIntersection()) {
      return new Set(
        type.types.flatMap((part) => [...this.typeIntents(part, next)]),
      );
    }
    return this.typeIntents(this.checker.getBaseConstraintOfType(type), next);
  }

  handoff(call, argument) {
    const signature = this.services.getResolvedSignature(call);
    if (!signature) return new Set();
    const index = call.arguments.indexOf(argument);
    const parameters = signature.getParameters();
    const declarations = parameters.map((symbol) =>
      symbol.declarations?.find(ts.isParameter),
    );
    const last = parameters.length - 1;
    const position =
      index <= last ? index : declarations[last]?.dotDotDotToken ? last : -1;
    if (position < 0) return new Set();
    let annotation = declarations[position]?.type;
    if (annotation && ts.isTypeOperatorNode(annotation))
      annotation = annotation.type;
    if (
      declarations[position]?.dotDotDotToken &&
      annotation &&
      ts.isArrayTypeNode(annotation)
    ) {
      annotation = annotation.elementType;
    }
    const represented = this.annotationIntents(annotation);
    const symbol = parameters[position];
    const callNode = this.services.esTreeNodeToTSNodeMap.get(call);
    const instantiated =
      symbol && this.checker.getTypeOfSymbolAtLocation(symbol, callNode);
    return new Set([...represented, ...this.typeIntents(instantiated)]);
  }

  memberPath(identifier, baseDepth) {
    let node = identifier;
    let depth = baseDepth;
    while (node.parent) {
      const parent = node.parent;
      if (parent.type === "MemberExpression" && parent.object === node) {
        node = parent;
        depth++;
      } else if (
        transparentExpressions.has(parent.type) &&
        parent.expression === node
      ) {
        node = parent;
      } else break;
    }
    return { node, depth };
  }

  writeTarget(node) {
    const parent = node.parent;
    return (
      (parent?.type === "AssignmentExpression" && parent.left === node) ||
      (parent?.type === "UpdateExpression" && parent.argument === node) ||
      (parent?.type === "UnaryExpression" &&
        parent.operator === "delete" &&
        parent.argument === node)
    );
  }

  storedEscape(node) {
    const parent = node.parent;
    return (
      (parent?.type === "AssignmentExpression" &&
        parent.right === node &&
        parent.left.type === "MemberExpression") ||
      (parent?.type === "Property" &&
        parent.value === node &&
        parent.parent.type === "ObjectExpression") ||
      (parent?.type === "ArrayExpression" && parent.elements.includes(node))
    );
  }

  returnEscape(node) {
    return (
      (node.parent?.type === "ReturnStatement" &&
        node.parent.argument === node) ||
      (node.parent?.type === "ArrowFunctionExpression" &&
        node.parent.body === node)
    );
  }

  collectionEscape(call) {
    return (
      call.type === "CallExpression" &&
      call.callee.type === "MemberExpression" &&
      (call.callee.computed
        ? call.callee.property.value
        : call.callee.property.name) === "push"
    );
  }

  mayHoldReference(type) {
    if (type.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) return true;
    if (type.isUnion())
      return type.types.some((part) => this.mayHoldReference(part));
    if (type.isIntersection())
      return type.types.every((part) => this.mayHoldReference(part));
    if (type.flags & ts.TypeFlags.TypeParameter) {
      const constraint = this.checker.getBaseConstraintOfType(type);
      return (
        !constraint || constraint === type || this.mayHoldReference(constraint)
      );
    }
    const primitive =
      ts.TypeFlags.StringLike |
      ts.TypeFlags.NumberLike |
      ts.TypeFlags.BooleanLike |
      ts.TypeFlags.BigIntLike |
      ts.TypeFlags.ESSymbolLike |
      ts.TypeFlags.EnumLike |
      ts.TypeFlags.Null |
      ts.TypeFlags.Undefined |
      ts.TypeFlags.Void |
      ts.TypeFlags.Never;
    return !(type.flags & primitive);
  }

  evidence(identifier, baseDepth, written) {
    const { node, depth } = this.memberPath(identifier, baseDepth);
    this.memberWrite(node, depth, written);
    const parent = node.parent;
    const reference = this.mayHoldReference(
      this.services.getTypeAtLocation(node),
    );
    if (reference && (this.returnEscape(node) || this.storedEscape(node)))
      this.mark(written, depth >= 1);
    if (
      !["CallExpression", "NewExpression"].includes(parent?.type) ||
      !parent.arguments.includes(node)
    )
      return;
    const targetIntents = this.handoff(parent, node);
    if (targetIntents.size)
      this.mark(written, depth >= 1 || targetIntents.has("re"));
    if (reference && this.collectionEscape(parent))
      this.mark(written, depth >= 1);
  }

  memberWrite(node, depth, written) {
    if (!depth) return;
    const parent = node.parent;
    const method = parent?.type === "CallExpression" && parent.callee === node;
    if (method || this.writeTarget(node)) this.mark(written, depth >= 2);
  }

  mark(written, nested) {
    written.add("wr");
    if (nested) written.add("re");
  }

  memberAlias(identifier) {
    const { node, depth } = this.memberPath(identifier, 0);
    const declaration = node.parent;
    if (
      !depth ||
      declaration?.type !== "VariableDeclarator" ||
      declaration.init !== node ||
      declaration.id.type !== "Identifier" ||
      declaration.parent.kind !== "const"
    )
      return undefined;
    const variable = this.source.getDeclaredVariables(declaration)[0];
    return variable && { variable, depth };
  }

  bindingDepth(identifier, pattern) {
    let node = identifier;
    let depth = 0;
    while (node !== pattern && node.parent) {
      if (
        node.parent.type === "Property" ||
        node.parent.type === "ArrayPattern"
      )
        depth++;
      node = node.parent;
    }
    return depth;
  }

  parameterShape(parameter) {
    const property = parameter.type === "TSParameterProperty";
    const value = property ? parameter.parameter : parameter;
    const pattern =
      value.type === "AssignmentPattern"
        ? value.left
        : value.type === "RestElement"
          ? value.argument
          : value;
    const annotation =
      pattern.typeAnnotation?.typeAnnotation ??
      value.typeAnnotation?.typeAnnotation;
    return { property, pattern, annotation };
  }

  inspectParameter(parameter, variables) {
    const { property, pattern, annotation } = this.parameterShape(parameter);
    if (!annotation) return;
    const intents = this.annotationIntents(
      this.services.esTreeNodeToTSNodeMap.get(annotation),
    );
    if (!intents.size) return;
    const written = new Set(property ? ["wr"] : []);
    const bound = variables.filter((variable) =>
      variable.defs.some(
        (definition) =>
          definition.type === "Parameter" &&
          definition.name.range[0] >= pattern.range[0] &&
          definition.name.range[1] <= pattern.range[1],
      ),
    );
    for (const variable of bound) {
      const depth = this.bindingDepth(variable.identifiers[0], pattern);
      for (const reference of variable.references) {
        this.evidence(reference.identifier, depth, written);
        const alias = depth === 0 && this.memberAlias(reference.identifier);
        alias?.variable.references.forEach((use) =>
          this.evidence(use.identifier, alias.depth, written),
        );
      }
    }
    for (const wrapper of intents) {
      if (!written.has(wrapper))
        this.context.report({
          node: pattern,
          messageId: wrapper === "re" ? "neverNested" : "neverWritten",
          data: {
            name:
              pattern.type === "Identifier"
                ? pattern.name
                : this.source.getText(pattern).split(":")[0],
            wrapper,
          },
        });
    }
  }

  inspect(node) {
    if (!node.body) return;
    const variables = this.source.getDeclaredVariables(node);
    node.params.forEach((parameter) =>
      this.inspectParameter(parameter, variables),
    );
  }
}

export default {
  meta: {
    type: "problem",
    schema: [],
    messages: {
      neverWritten:
        "'{{name}}' is declared {{wrapper}}<> but never written; declare r<>.",
      neverNested:
        "'{{name}}' is declared re<> but never written below the top level; declare r<> or wr<>.",
    },
  },
  create(context) {
    const analysis = new WriteAnalysis(context);
    const inspect = (node) => analysis.inspect(node);
    return {
      "FunctionDeclaration:exit": inspect,
      "FunctionExpression:exit": inspect,
      "ArrowFunctionExpression:exit": inspect,
    };
  },
};
