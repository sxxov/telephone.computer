const platformName = /^(?:ios|android)$/;
// The names a platform flag usually has: `ios`, `isAndroid`, `IS_IOS`.
const platformFlag = /^(?:is_?)?(?:ios|android)$/i;
const comparison = new Set(["==", "===", "!=", "!=="]);

function isPlatformMember(node) {
  return node.type === "MemberExpression" && node.object.name === "Platform";
}

function isPlatformLiteral(node) {
  return node.type === "Literal" && platformName.test(String(node.value));
}

function isPlatformFlag(node) {
  return node.type === "Identifier" && platformFlag.test(node.name);
}

export default {
  meta: {
    type: "problem",
    schema: [],
    docs: {
      description:
        "Screens and components never branch on the platform: the kit resolves it, and lib/platform supplies platform text and store names.",
    },
    messages: {
      platform:
        "Do not use `Platform` in feature code: the kit resolves the platform; use lib/platform (`platformText`, `store`) for platform-specific text.",
      compare:
        'Do not compare with "{{name}}" in feature code: the kit resolves the platform.',
      flag: "Do not branch on a platform flag (`{{name}}`) in feature code: the kit resolves the platform.",
    },
  },
  create(context) {
    function flagged(test) {
      if (isPlatformFlag(test))
        context.report({
          node: test,
          messageId: "flag",
          data: { name: test.name },
        });
    }
    return {
      ImportSpecifier(node) {
        if (node.imported.name === "Platform")
          context.report({ node, messageId: "platform" });
      },
      "MemberExpression[object.name='Platform']": (node) =>
        context.report({ node, messageId: "platform" }),
      BinaryExpression(node) {
        if (!comparison.has(node.operator)) return;
        // `Platform.OS === "ios"` is already reported once, as the `Platform` use.
        if (isPlatformMember(node.left) || isPlatformMember(node.right)) return;
        for (const side of [node.left, node.right])
          if (isPlatformLiteral(side))
            context.report({
              node,
              messageId: "compare",
              data: { name: side.value },
            });
      },
      SwitchCase(node) {
        if (node.test !== null && isPlatformLiteral(node.test))
          context.report({
            node,
            messageId: "compare",
            data: { name: node.test.value },
          });
      },
      ConditionalExpression: (node) => flagged(node.test),
      "UnaryExpression[operator='!']": (node) => flagged(node.argument),
      IfStatement: (node) => flagged(node.test),
      LogicalExpression(node) {
        flagged(node.left);
        flagged(node.right);
      },
    };
  },
};
