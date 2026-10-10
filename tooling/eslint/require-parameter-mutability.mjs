import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { ESLintUtils } from "@typescript-eslint/utils";
import ts from "typescript";

const canonicalPath = fileURLToPath(new URL("../../types/mutability.d.ts", import.meta.url));
const scalarFlags = ts.TypeFlags.StringLike | ts.TypeFlags.NumberLike |
  ts.TypeFlags.BooleanLike | ts.TypeFlags.BigIntLike | ts.TypeFlags.ESSymbolLike |
  ts.TypeFlags.Null | ts.TypeFlags.Undefined | ts.TypeFlags.Void | ts.TypeFlags.Never;

export default {
  meta: {
    type: "problem",
    docs: { description: "Require canonical read/write intent on reference parameters" },
    schema: [],
    messages: {
      intent: "Declare reference parameter '{{name}}' with canonical r<T>, re<T>, or wr<T> intent.",
      any: "Parameter '{{name}}' uses any as its type or intent payload; use a concrete type with intent or unknown for opaque input.",
    },
  },
  create(context) {
    const services = ESLintUtils.getParserServices(context);
    const checker = services.program.getTypeChecker();

    function classify(type, seen = new Set()) {
      if (type.flags & ts.TypeFlags.Any) return "any";
      if (type.flags & (scalarFlags | ts.TypeFlags.Unknown)) return "plain";
      const symbol = type.aliasSymbol ?? type.getSymbol();
      if (symbol?.name === "Type" && symbol.declarations?.some(declaration =>
        /\/node_modules\/(?:arktype\/|@ark\/)/.test(
          declaration.getSourceFile().fileName.replaceAll("\\", "/"),
        ))) return "plain";
      if (seen.has(type)) return "reference";
      const next = new Set(seen).add(type);
      if (type.isUnionOrIntersection()) {
        const branches = type.types.map(branch => classify(branch, next));
        if (branches.includes("any")) return "any";
        if (type.isIntersection() && type.types.some(branch => branch.flags & scalarFlags)) return "plain";
        return branches.every(branch => branch === "plain") ? "plain" : "reference";
      }
      const constraint = checker.getBaseConstraintOfType(type);
      return constraint && constraint !== type && !(constraint.flags & ts.TypeFlags.Unknown)
        ? classify(constraint, next)
        : "reference";
    }

    function resolveSymbol(name) {
      const symbol = checker.getSymbolAtLocation(name);
      return symbol && symbol.flags & ts.SymbolFlags.Alias
        ? checker.getAliasedSymbol(symbol)
        : symbol;
    }

    function annotationProblem(node, bindings = new Map(), activeAliases = new Set(), wrapped = false) {
      if (ts.isParenthesizedTypeNode(node)) return annotationProblem(node.type, bindings, activeAliases, wrapped);
      if (ts.isTypeReferenceNode(node)) {
        const symbol = resolveSymbol(node.typeName);
        const binding = bindings.get(symbol);
        // A substitution resumes in the argument's lexical environment, not the alias body's.
        if (binding) return annotationProblem(binding.node, binding.bindings, binding.activeAliases, wrapped);
        const declaration = symbol?.declarations?.find(ts.isTypeAliasDeclaration);
        if (declaration && resolve(declaration.getSourceFile().fileName) === canonicalPath &&
            ["r", "re", "wr"].includes(declaration.name.text)) {
          const argument = node.typeArguments?.[0];
          return argument ? annotationProblem(argument, bindings, activeAliases, true) : "intent";
        }
        if (declaration) {
          if (activeAliases.has(declaration)) return "intent";
          const nextBindings = new Map(bindings);
          const nextAliases = new Set(activeAliases).add(declaration);
          for (const [index, parameter] of (declaration.typeParameters ?? []).entries()) {
            const argument = node.typeArguments?.[index];
            if (argument) {
              nextBindings.set(checker.getSymbolAtLocation(parameter.name), {
                node: argument, bindings, activeAliases,
              });
            } else if (parameter.default) {
              nextBindings.set(checker.getSymbolAtLocation(parameter.name), {
                node: parameter.default, bindings: new Map(nextBindings), activeAliases: nextAliases,
              });
            }
          }
          return annotationProblem(declaration.type, nextBindings, nextAliases, wrapped);
        }
      }
      if (ts.isUnionTypeNode(node) || ts.isIntersectionTypeNode(node)) {
        const problems = node.types.map(branch => annotationProblem(branch, bindings, activeAliases, wrapped));
        return problems.includes("any") ? "any" : problems.includes("intent") ? "intent" : null;
      }
      const kind = classify(checker.getTypeFromTypeNode(node));
      return kind === "any" ? "any" : kind === "plain" || wrapped ? null : "intent";
    }

    return {
      Program(program) {
        const source = services.esTreeNodeToTSNodeMap.get(program);
        function visit(node) {
          if (ts.isParameter(node)) {
            const type = node.type
              ? checker.getTypeFromTypeNode(node.type)
              : checker.getTypeAtLocation(node.name);
            const kind = classify(type);
            const problem = kind === "any" ? "any" : kind === "reference"
              ? node.type ? annotationProblem(node.type) : "intent"
              : null;
            if (problem) {
              context.report({
                node: services.tsNodeToESTreeNodeMap.get(node.name),
                messageId: problem,
                data: { name: node.name.getText(source) },
              });
            }
          }
          ts.forEachChild(node, visit);
        }
        visit(source);
      },
    };
  },
};
