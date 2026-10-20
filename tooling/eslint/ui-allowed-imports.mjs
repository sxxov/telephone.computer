import { literalText, locate, resolveImport } from "./ui-paths.mjs";

// Packages a screen, component or route may import. Native UI sources
// (react-native, @expo/ui, expo-glass-effect, FlashList, gesture handler,
// safe-area, keyboard controller, ...) are not here: only the kit imports them.
const packages = [
  /^react$/,
  /^expo-router$/,
  /^@tanstack\/react-query$/,
  /^@common\/contracts(?:\/|$)/,
];
// Folders and modules of the messenger package that hold logic, not views.
const logicModules =
  /^src\/(?:(?:lib|api|native|db|data)(?:\/|$)|(?:limits|timers)$)/;

// Another feature's views are reported; its logic modules (api, routes, text,
// ...) are not: moving those is the logic track's work (RFC §8.2). A route
// file composes screens of any feature.
function featureKind(file, name, folder) {
  if (file.area === "app" || name === file.feature) return "ok";
  return folder === "screens" || folder === "components" ? "feature" : "ok";
}

function kind(file, target, source) {
  if (target === undefined)
    return packages.some((pattern) => pattern.test(source)) ? "ok" : "package";
  if (target === "src/ui") return "ok";
  if (target.startsWith("src/ui/")) {
    // The catalogue routes are the one place that reaches the catalogue.
    const catalogue =
      file.local.startsWith("app/ui-catalogue/") &&
      target.startsWith("src/ui/catalogue/");
    return catalogue ? "ok" : "kit";
  }
  if (logicModules.test(target)) return "ok";
  const feature = /^src\/features\/([^/]+)(?:\/([^/]+))?/.exec(target);
  if (feature !== null) return featureKind(file, feature[1], feature[2]);
  // Routes may import their sibling route modules.
  return file.area === "app" && target.startsWith("app/") ? "ok" : "other";
}

export default {
  meta: {
    type: "problem",
    schema: [],
    docs: {
      description:
        "Screens, components and routes import only the kit's front door, src/lib, React, expo-router, TanStack Query, the contracts and their own feature.",
    },
    messages: {
      package:
        '"{{source}}" is not allowed in screens, components and routes: native and third-party UI is imported only inside src/ui; use a kit component.',
      kit: '"{{source}}" is inside the kit: import from src/ui (its index) only.',
      feature:
        '"{{source}}" is another feature\'s screen or component: share it through the kit.',
      other:
        '"{{source}}" is not on the import allowlist: use src/ui, src/lib, src/api, src/native, src/db, src/data or this feature.',
    },
  },
  create(context) {
    const file = locate(context.filename);
    if (file === undefined) return {};
    function check(node) {
      const source = literalText(node);
      if (source === undefined) return;
      const found = kind(file, resolveImport(file, source), source);
      if (found !== "ok")
        context.report({ node, messageId: found, data: { source } });
    }
    return {
      ImportDeclaration: (node) => check(node.source),
      ExportNamedDeclaration: (node) => check(node.source),
      ExportAllDeclaration: (node) => check(node.source),
      ImportExpression: (node) => check(node.source),
      "CallExpression[callee.name='require']": (node) =>
        check(node.arguments[0]),
    };
  },
};
