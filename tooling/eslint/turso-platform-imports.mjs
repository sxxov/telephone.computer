import { dirname, resolve } from "node:path";

const adapter = resolve(
  import.meta.dirname,
  "../../packages/server/api/src/adapters/turso-platform",
);
const extension = /\.(?:[cm]?[jt]s|[jt]sx)$/;

export default {
  rules: {
    "turso-platform-imports": {
      meta: {
        type: "problem",
        schema: [],
        messages: {
          entrypoint: "Only API main.ts may import the Turso Platform adapter.",
        },
      },
      create(context) {
        function check(source) {
          if (source === null || source === undefined) return;
          const name =
            source.type === "TemplateLiteral" && source.expressions.length === 0
              ? source.quasis[0].value.cooked
              : source.value;
          if (typeof name !== "string") return;
          const target =
            name.startsWith(".") || name.startsWith("/")
              ? resolve(dirname(context.filename), name).replace(extension, "")
              : undefined;
          if (
            name === "@server/api/adapters/turso-platform" ||
            target === adapter
          )
            context.report({ node: source, messageId: "entrypoint" });
        }
        return {
          ImportDeclaration: (node) => check(node.source),
          ExportNamedDeclaration: (node) => check(node.source),
          ExportAllDeclaration: (node) => check(node.source),
          ImportExpression: (node) => check(node.source),
        };
      },
    },
  },
};
