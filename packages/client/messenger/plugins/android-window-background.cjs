// Android: the window behind the app is the page's tone, light and dark. Without
// it the theme (AppCompat's DayNight) paints its own default under the app: white
// in light and #303030 in dark. That shows as a blank grey frame on a cold start
// and while the activity is recreated for a text size change, before the first
// screen is drawn (AD5-4). The values are the page tokens of
// `src/ui/theme/colors.ts`, passed in from app.config.ts, where a test holds
// them equal to the splash's.
const {
  AndroidConfig,
  withAndroidColors,
  withAndroidColorsNight,
  withAndroidStyles,
} = require("expo/config-plugins");

const COLOR = "windowBackgroundPage";
const ITEM = "android:windowBackground";

function withColor(config, withColors, value) {
  return withColors(config, (modConfig) => {
    modConfig.modResults = AndroidConfig.Colors.assignColorValue(
      modConfig.modResults,
      { name: COLOR, value },
    );
    return modConfig;
  });
}

module.exports = function withAndroidWindowBackground(config, props) {
  const { light, dark } = props ?? {};
  if (typeof light !== "string" || typeof dark !== "string")
    throw new Error(
      "android-window-background needs a light and a dark colour",
    );
  const withColors = withColor(
    withColor(config, withAndroidColors, light),
    withAndroidColorsNight,
    dark,
  );
  return withAndroidStyles(withColors, (modConfig) => {
    modConfig.modResults = AndroidConfig.Styles.assignStylesValue(
      modConfig.modResults,
      {
        add: true,
        parent: AndroidConfig.Styles.getAppThemeGroup(),
        name: ITEM,
        value: `@color/${COLOR}`,
      },
    );
    return modConfig;
  });
};
