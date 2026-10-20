// The words of a name that say it holds a visual size: `AVATAR_SIZE`,
// `rowHeight`, `gap`.
const stylingWord =
  /^(?:sizes?|glyphs?|gaps?|pads?|padding|insets?|radius|radii|avatars?|heights?|widths?|opacity|elevations?|margins?|spacing)$/;

function words(name) {
  return name
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .split(/[_$]+/)
    .filter(Boolean)
    .map((word) => word.toLowerCase());
}

const arithmetic = new Set(["+", "-", "*", "/", "%", "**"]);

// A number, arithmetic on numbers or on other constants, or an object or
// array made only of those.
function numeric(node) {
  switch (node.type) {
    case "Literal":
      return typeof node.value === "number";
    case "Identifier":
      return true;
    case "UnaryExpression":
      return (
        (node.operator === "-" || node.operator === "+") &&
        numeric(node.argument)
      );
    case "BinaryExpression":
      return (
        arithmetic.has(node.operator) &&
        numeric(node.left) &&
        numeric(node.right)
      );
    case "TSAsExpression":
    case "TSSatisfiesExpression":
      return numeric(node.expression);
    case "ObjectExpression":
      return (
        node.properties.length > 0 &&
        node.properties.every(
          (property) => property.type === "Property" && numeric(property.value),
        )
      );
    case "ArrayExpression":
      return (
        node.elements.length > 0 &&
        node.elements.every((element) => element !== null && numeric(element))
      );
    default:
      return false;
  }
}

// A lone identifier or a bare reference is not a number by itself.
function holdsNumber(node) {
  return node.type !== "Identifier" && numeric(node);
}

function moduleLevel(declaration) {
  const parent = declaration.parent;
  return (
    parent.type === "Program" ||
    (parent.type === "ExportNamedDeclaration" &&
      parent.parent.type === "Program")
  );
}

export default {
  meta: {
    type: "problem",
    schema: [],
    docs: {
      description:
        "Screens and components declare no module-level numeric constants whose names say they size, space or round something.",
    },
    messages: {
      constant:
        "`{{name}}` is a styling constant in feature code: use a kit prop or a theme role.",
    },
  },
  create(context) {
    return {
      VariableDeclarator(node) {
        if (node.id.type !== "Identifier" || node.init === null) return;
        if (!moduleLevel(node.parent) || !holdsNumber(node.init)) return;
        if (words(node.id.name).some((word) => stylingWord.test(word)))
          context.report({
            node,
            messageId: "constant",
            data: { name: node.id.name },
          });
      },
    };
  },
};
