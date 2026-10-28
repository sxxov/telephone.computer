// Android: the window behind the app is the page's tone, light and dark. Without
// it the theme (AppCompat's DayNight) paints its own default under the app: white
// in light and #303030 in dark. That shows as a blank grey frame on a cold start
// and while the activity is recreated for a text size change, before the first
// screen is drawn (AD5-4). The values are the page tokens of
// `src/ui/theme/colors.ts`, passed in from app.config.ts, where a test holds
// them equal to the splash's.
//
// The status bar's icons follow the page the same way: dark on the light page and light on the dark one from the
// first frame of the window (`android:windowLightStatusBar`, a bool that differs in the night resources). Without
// it the window's theme draws white icons on the light page until the first screen sets the bar's style, nearly
// invisible for the seconds the app loads (UL-73-LAUNCH-4).
const {
  AndroidConfig,
  withAndroidColors,
  withAndroidColorsNight,
  withAndroidStyles,
  withDangerousMod,
} = require("expo/config-plugins");
const { mkdir, writeFile } = require("node:fs/promises");
const { join } = require("node:path");

const COLOR = "windowBackgroundPage";
const ITEM = "android:windowBackground";
const BOOL = "windowLightStatusBarPage";
const BOOL_ITEM = "android:windowLightStatusBar";

/** `values/bools.xml` for the light resources (dark icons: true) and `values-night/bools.xml` for the dark ones. */
function withStatusBarBools(config) {
  return withDangerousMod(config, [
    "android",
    async (modConfig) => {
      const res = await AndroidConfig.Paths.getResourceFolderAsync(
        modConfig.modRequest.projectRoot,
      );
      for (const [folder, light] of [
        ["values", true],
        ["values-night", false],
      ]) {
        await mkdir(join(res, folder), { recursive: true });
        await writeFile(
          join(res, folder, "status_bar_bools.xml"),
          `<resources>\n  <bool name="${BOOL}">${String(light)}</bool>\n</resources>\n`,
        );
      }
      return modConfig;
    },
  ]);
}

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
  return withStatusBarBools(
    withAndroidStyles(withColors, (modConfig) => {
      for (const [name, value] of [
        [ITEM, `@color/${COLOR}`],
        [BOOL_ITEM, `@bool/${BOOL}`],
      ])
        modConfig.modResults = AndroidConfig.Styles.assignStylesValue(
          modConfig.modResults,
          {
            add: true,
            parent: AndroidConfig.Styles.getAppThemeGroup(),
            name,
            value,
          },
        );
      return modConfig;
    }),
  );
};
