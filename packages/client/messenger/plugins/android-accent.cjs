// Android: the app theme's accent is the neutral of C135, not AppCompat's
// default teal. Native views that take their tint from the theme instead of
// from props draw in it: the top app bar's search view (its caret, selection
// handles and underline) and any text field left to the system's colours.
// The values are the kit's primary token on Android (src/ui/theme/tokens.ts):
// near-black on the light theme, near-white on the dark one (DR-08).
const {
  AndroidConfig,
  withAndroidColors,
  withAndroidColorsNight,
  withAndroidStyles,
} = require("expo/config-plugins");

const COLOR = "colorAccentNeutral";
const LIGHT = "#171717";
const DARK = "#EDEDED";
// The theme attributes AppCompat reads for a control's accent.
const ITEMS = ["colorAccent", "colorControlActivated"];

function withColor(config, withColors, value) {
  return withColors(config, (modConfig) => {
    modConfig.modResults = AndroidConfig.Colors.assignColorValue(
      modConfig.modResults,
      { name: COLOR, value },
    );
    return modConfig;
  });
}

module.exports = function withAndroidAccent(config) {
  const withColors = withColor(
    withColor(config, withAndroidColors, LIGHT),
    withAndroidColorsNight,
    DARK,
  );
  return withAndroidStyles(withColors, (modConfig) => {
    for (const name of ITEMS)
      modConfig.modResults = AndroidConfig.Styles.assignStylesValue(
        modConfig.modResults,
        {
          add: true,
          parent: AndroidConfig.Styles.getAppThemeGroup(),
          name,
          value: `@color/${COLOR}`,
        },
      );
    return modConfig;
  });
};
