import allowedImports from "./ui-allowed-imports.mjs";
import noNativeUi from "./ui-no-native-ui.mjs";
import noPlatformBranch from "./ui-no-platform-branch.mjs";
import noStyle from "./ui-no-style.mjs";
import kitValues from "./ui-kit-values.mjs";
import noStylingConstants from "./ui-no-styling-constants.mjs";
import { kitScope, kitValueExempt, uiScope } from "./ui-paths.mjs";

// The rules that hold screens, components and routes to the UI library, and
// the kit to its theme (docs/architecture/ui-library.md §9.2). They join the
// `telephone.computer` plugin, so their ids are `telephone.computer/ui/<name>`.
const screenRules = {
  "ui/allowed-imports": allowedImports,
  "ui/no-style": noStyle,
  "ui/no-platform-branch": noPlatformBranch,
  "ui/no-native-ui": noNativeUi,
  "ui/no-styling-constants": noStylingConstants,
};

export const rules = { ...screenRules, "ui/kit-values": kitValues };

// The five screen rules, only in the files of `uiScope`.
export const block = {
  files: uiScope,
  rules: Object.fromEntries(
    Object.keys(screenRules).map((name) => [
      `telephone.computer/${name}`,
      "error",
    ]),
  ),
};

// The kit's value rules, inside `src/ui` outside the theme and the catalogue (UL-30).
export const kitBlock = {
  files: kitScope,
  ignores: kitValueExempt,
  rules: { "telephone.computer/ui/kit-values": "error" },
};
