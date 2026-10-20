// `Stack.SearchBar`, `Stack.Toolbar`, `Stack.Toolbar.Button`, ...
const nativeMember = /^(?:SearchBar|Toolbar)/;

// The tag a member name belongs to, so `<Stack.Toolbar>` is reported once and
// its closing tag is not.
function opensElement(node) {
  let current = node;
  while (current.parent.type === "JSXMemberExpression")
    current = current.parent;
  return current.parent.type === "JSXOpeningElement";
}

export default {
  meta: {
    type: "problem",
    schema: [],
    docs: {
      description:
        "Screens and components do not use the native header search bar, the native toolbar or Alert: the kit owns them.",
    },
    messages: {
      header:
        "Do not use `Stack.{{name}}` in feature code: the kit's screen templates own the header and search.",
      alert:
        "Do not use `Alert` in feature code: use the kit's dialogs service.",
    },
  },
  create(context) {
    function header(node, name) {
      if (nativeMember.test(name))
        context.report({ node, messageId: "header", data: { name } });
    }
    return {
      JSXMemberExpression(node) {
        const direct =
          node.object.type === "JSXIdentifier" && node.object.name === "Stack";
        if (direct && opensElement(node)) header(node, node.property.name);
      },
      "MemberExpression[object.name='Stack']": (node) =>
        header(node, node.property.name ?? ""),
      "MemberExpression[object.name='Alert']": (node) =>
        context.report({ node, messageId: "alert" }),
      ImportSpecifier(node) {
        if (
          node.imported.name === "Alert" &&
          node.parent.source.value === "react-native"
        )
          context.report({ node, messageId: "alert" });
      },
    };
  },
};
