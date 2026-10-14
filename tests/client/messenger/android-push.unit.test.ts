import { expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { makeTempDir } from "../../support/tmp";

const messenger = fileURLToPath(
  new URL("../../../packages/client/messenger/", import.meta.url),
);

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

type PushOptions = { googleServicesFile?: string; work?: string };
type Plugin = (config: r<ExpoConfig>, options: r<PushOptions>) => ExpoConfig;

// The generated project's files the plugin edits, as Expo's Android template writes them.
const MANIFEST = `<manifest xmlns:android="http://schemas.android.com/apk/res/android">
  <application android:name=".MainApplication" />
</manifest>
`;
const PROJECT_GRADLE = `buildscript {
  repositories {
    google()
    mavenCentral()
  }
  dependencies {
    classpath('com.android.tools.build:gradle')
    classpath('com.facebook.react:react-native-gradle-plugin')
  }
}
`;
const APP_GRADLE = `apply plugin: "com.android.application"
android {
}
`;

/** The plugin entry and options the app's config passes, read from app.config.ts. */
async function configuredPlugin(): Promise<{
  plugin: Plugin;
  options: PushOptions;
  scheme: unknown;
}> {
  const config = (await import(join(messenger, "app.config.ts"))) as {
    default: ExpoConfig;
  };
  const entry = config.default.plugins?.find(
    (plugin: unknown) =>
      Array.isArray(plugin) &&
      typeof plugin[0] === "string" &&
      plugin[0].includes("android-push"),
  ) as [string, PushOptions] | undefined;
  if (entry === undefined) throw new Error("Push plugin not configured");
  const plugin = (await import(join(messenger, entry[0]))) as {
    default: Plugin;
  };
  return {
    plugin: plugin.default,
    options: entry[1],
    scheme: config.default.scheme,
  };
}

async function prebuildAndroid(project: string, options: r<PushOptions>) {
  const android = join(project, "android");
  const main = join(android, "app/src/main");
  await mkdir(join(main, "res"), { recursive: true });
  await writeFile(join(main, "AndroidManifest.xml"), MANIFEST);
  await writeFile(join(android, "build.gradle"), PROJECT_GRADLE);
  await writeFile(join(android, "app/build.gradle"), APP_GRADLE);
  const { plugin, scheme } = await configuredPlugin();
  const applied = plugin(
    {
      name: "telephone.computer",
      slug: "telephone-computer",
      scheme,
      android: { package: "computer.telephone.messenger" },
    },
    options,
  );
  await configPlugins.compileModsAsync(applied, {
    projectRoot: project,
    platforms: ["android"],
    assertMissingModProviders: false,
  });
  const copied = join(android, "app/google-services.json");
  return {
    manifest: await readFile(join(main, "AndroidManifest.xml"), "utf8"),
    projectGradle: await readFile(join(android, "build.gradle"), "utf8"),
    appGradle: await readFile(join(android, "app/build.gradle"), "utf8"),
    googleServices: existsSync(copied)
      ? await readFile(copied, "utf8")
      : undefined,
  };
}

test("the app passes the build's google-services path and push work to the plugin", async () => {
  const { options } = await configuredPlugin();
  expect(Object.keys(options).sort()).toEqual(["googleServicesFile", "work"]);
});

test("a build with a google-services file copies it and applies Google's services plugin", async () => {
  const project = await makeTempDir("telephone-computer-push-");
  try {
    // A stand-in file; the owner's real one stays in .secrets/ and is only ever copied.
    const source = join(project, "stand-in-google-services.json");
    await writeFile(source, '{"project_info":{"project_id":"stand-in"}}');
    const built = await prebuildAndroid(project, {
      googleServicesFile: source,
    });
    expect(built.googleServices).toBe(
      '{"project_info":{"project_id":"stand-in"}}',
    );
    expect(built.projectGradle).toContain(
      `dependencies {\n    classpath("com.google.gms:google-services:4.5.0")`,
    );
    expect(built.appGradle).toContain(
      'apply plugin: "com.google.gms.google-services"',
    );
    expect(built.manifest).toContain(
      'android:name="computer.telephone.push.work" android:value="short-service"',
    );
    // A notification opens its chat through the app's own deep link scheme (M4b).
    expect(built.manifest).toContain(
      'android:name="computer.telephone.push.scheme" android:value="telephone-computer"',
    );
    expect(built.manifest).not.toContain("REMOTE_MESSAGING");
  } finally {
    await rm(project, { recursive: true, force: true });
  }
});

test("a build without the file has no FCM; remote-messaging declares its type and permission", async () => {
  const project = await makeTempDir("telephone-computer-push-");
  try {
    const built = await prebuildAndroid(project, { work: "remote-messaging" });
    expect(built.googleServices).toBeUndefined();
    expect(built.projectGradle).toBe(PROJECT_GRADLE);
    expect(built.appGradle).toBe(APP_GRADLE);
    expect(built.manifest).toContain(
      'android:name="android.permission.FOREGROUND_SERVICE_REMOTE_MESSAGING"',
    );
    expect(built.manifest).toContain(
      'android:name="computer.telephone.connectors.push.PushFetchService" android:foregroundServiceType="remoteMessaging" tools:replace="android:foregroundServiceType"',
    );
    expect(built.manifest).toContain(
      'xmlns:tools="http://schemas.android.com/tools"',
    );
    expect(built.manifest).toContain('android:value="remote-messaging"');
  } finally {
    await rm(project, { recursive: true, force: true });
  }
});

test("an unknown push work is refused before anything is built", async () => {
  const { plugin } = await configuredPlugin();
  expect(() =>
    plugin({ name: "x", slug: "x" }, { work: "background-thread" }),
  ).toThrow("TELEPHONE_PUSH_WORK must be one of");
});
