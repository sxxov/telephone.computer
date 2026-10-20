import allowedImports from "./ui-allowed-imports.mjs";
import noNativeUi from "./ui-no-native-ui.mjs";
import noPlatformBranch from "./ui-no-platform-branch.mjs";
import noStyle from "./ui-no-style.mjs";
import noStylingConstants from "./ui-no-styling-constants.mjs";
import { uiScope } from "./ui-paths.mjs";

// The rules that hold screens, components and routes to the UI library
// (docs/architecture/ui-library.md §9.2). They join the `telephone.computer`
// plugin, so their ids are `telephone.computer/ui/<name>`.
export const rules = {
  "ui/allowed-imports": allowedImports,
  "ui/no-style": noStyle,
  "ui/no-platform-branch": noPlatformBranch,
  "ui/no-native-ui": noNativeUi,
  "ui/no-styling-constants": noStylingConstants,
};

// One config block: the five rules, only in the files of `uiScope`.
export const block = {
  files: uiScope,
  rules: Object.fromEntries(
    Object.keys(rules).map((name) => [`telephone.computer/${name}`, "error"]),
  ),
};
