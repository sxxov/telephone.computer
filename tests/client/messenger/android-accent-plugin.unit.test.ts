import { expect, test } from "bun:test";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { makeTempDir } from "../../support/tmp";

const messenger = fileURLToPath(
  new URL("../../../packages/client/messenger/", import.meta.url),
);

// The config plugins the app uses, from the app's own Expo install.
type ExpoConfig = Record<string, unknown> & { plugins?: unknown[] };
type ConfigPlugins = {
  compileModsAsync(
    config: r<ExpoConfig>,
    props: r<{
      projectRoot: string;
      platforms: string[];
      assertMissingModProviders: boolean;
    }>,
  ): Promise<ExpoConfig>;
};
const configPlugins = (await import(
  Bun.resolveSync("expo/config-plugins", messenger)
)) as ConfigPlugins;

/** The theme as Expo's template writes it: AppCompat, with a primary colour and no accent. */
const STYLES = `<resources xmlns:tools="http://schemas.android.com/tools">
  <style name="AppTheme" parent="Theme.AppCompat.DayNight.NoActionBar">
    <item name="colorPrimary">@color/colorPrimary</item>
  </style>
</resources>
`;
const COLORS = `<resources>
  <color name="colorPrimary">#023c69</color>
</resources>
`;

/** The app's configured accent plugin, run through Expo's mod compiler on a template project. */
async function prebuildAndroid(project: string) {
  const config = (await import(join(messenger, "app.config.ts"))) as {
    default: ExpoConfig;
  };
  const entry = config.default.plugins?.find(
    (plugin: unknown) =>
      typeof plugin === "string" && plugin.includes("android-accent"),
  );
  if (typeof entry !== "string")
    throw new Error("Accent plugin not configured");
  const plugin = (await import(join(messenger, entry))) as {
    default: (config: r<ExpoConfig>) => ExpoConfig;
  };
  const res = join(project, "android/app/src/main/res");
  await mkdir(join(res, "values"), { recursive: true });
  await writeFile(join(res, "values/styles.xml"), STYLES);
  await writeFile(join(res, "values/colors.xml"), COLORS);
  const applied = plugin.default({
    name: "telephone.computer",
    slug: "telephone-computer",
    android: { package: "computer.telephone.messenger" },
  });
  await configPlugins.compileModsAsync(applied, {
    projectRoot: project,
    platforms: ["android"],
    assertMissingModProviders: false,
  });
  const read = (path: string) => readFile(join(res, path), "utf8");
  return {
    styles: await read("values/styles.xml"),
    light: await read("values/colors.xml"),
    dark: await read("values-night/colors.xml"),
  };
}

test("the Android theme's accent is the neutral, light and dark, so native views that take the theme's tint (the search view's caret) are not AppCompat's teal", async () => {
  const project = await makeTempDir("android-accent");
  try {
    const { styles, light, dark } = await prebuildAndroid(project);
    for (const item of ["colorAccent", "colorControlActivated"])
      expect(styles).toContain(
        `<item name="${item}">@color/colorAccentNeutral</item>`,
      );
    // The template's own primary is left as it was.
    expect(styles).toContain('<item name="colorPrimary">');
    expect(light).toContain('<color name="colorAccentNeutral">#171717</color>');
    expect(dark).toContain('<color name="colorAccentNeutral">#EDEDED</color>');
  } finally {
    await rm(project, { recursive: true, force: true });
  }
});
