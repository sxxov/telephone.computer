// A value that is a plain string is a role name (`textStyle="title"`), not a
// style object.
function isRole(attribute) {
  const value = attribute.value;
  if (value === null || value === undefined) return false;
  if (value.type === "Literal") return true;
  return (
    value.type === "JSXExpressionContainer" &&
    value.expression.type === "Literal" &&
    typeof value.expression.value === "string"
  );
}

export default {
  meta: {
    type: "problem",
    schema: [],
    docs: {
      description:
        "Screens and components carry no style prop and no StyleSheet; layout goes through the kit's layout roles.",
    },
    messages: {
      style:
        "Do not pass `{{name}}` in feature code: use the kit component's props and layout roles.",
      sheet:
        "Do not use StyleSheet in feature code: sizes, colours and spacing live in the kit and the theme.",
    },
  },
  create(context) {
    return {
      JSXAttribute(node) {
        if (node.name.type !== "JSXIdentifier") return;
        const name = node.name.name;
        if (name === "style" || (/[a-z]Style$/.test(name) && !isRole(node)))
          context.report({ node, messageId: "style", data: { name } });
      },
      Identifier(node) {
        if (node.name !== "StyleSheet") return;
        const parent = node.parent;
        const member = parent.type === "MemberExpression";
        const key = parent.type === "Property" && parent.key === node;
        const imported =
          parent.type === "ImportSpecifier" && parent.imported === node;
        if ((member && parent.property === node) || key || imported) return;
        context.report({ node, messageId: "sheet" });
      },
    };
  },
};
