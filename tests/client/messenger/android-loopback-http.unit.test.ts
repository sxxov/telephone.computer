import { expect, test } from "bun:test";
import { existsSync } from "node:fs";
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

const MANIFEST = `<manifest xmlns:android="http://schemas.android.com/apk/res/android">
  <application android:name=".MainApplication" />
</manifest>
`;

/** The app's configured loopback plugin, run through Expo's mod compiler for a control URL. */
async function prebuildAndroid(project: string, controlUrl: string) {
  const config = (await import(join(messenger, "app.config.ts"))) as {
    default: ExpoConfig;
  };
  const entry = config.default.plugins?.find(
    (plugin: unknown) =>
      typeof plugin === "string" && plugin.includes("loopback-http"),
  );
  if (typeof entry !== "string")
    throw new Error("Loopback plugin not configured");
  const plugin = (await import(join(messenger, entry))) as {
    default: (config: r<ExpoConfig>) => ExpoConfig;
  };
  const main = join(project, "android/app/src/main");
  await mkdir(join(main, "res"), { recursive: true });
  await writeFile(join(main, "AndroidManifest.xml"), MANIFEST);
  const previous = process.env.EXPO_PUBLIC_CONTROL_URL;
  process.env.EXPO_PUBLIC_CONTROL_URL = controlUrl;
  try {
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
  } finally {
    if (previous === undefined) delete process.env.EXPO_PUBLIC_CONTROL_URL;
    else process.env.EXPO_PUBLIC_CONTROL_URL = previous;
  }
  const rules = join(main, "res/xml/network_security_config.xml");
  return {
    manifest: await readFile(join(main, "AndroidManifest.xml"), "utf8"),
    rules: existsSync(rules) ? await readFile(rules, "utf8") : undefined,
  };
}

test("a build for a local API over HTTP permits cleartext to loopback only", async () => {
  const project = await makeTempDir("telephone-computer-loopback-");
  try {
    const { manifest, rules } = await prebuildAndroid(
      project,
      "http://127.0.0.1:8787",
    );
    expect(manifest).toContain(
      'android:networkSecurityConfig="@xml/network_security_config"',
    );
    expect(rules).toContain(
      '<base-config cleartextTrafficPermitted="false" />',
    );
    const permitted = [
      ...(rules ?? "").matchAll(/<domain [^>]*>([^<]+)<\/domain>/g),
    ].map((match) => match[1]);
    expect(permitted).toEqual(["127.0.0.1", "localhost"]);
  } finally {
    await rm(project, { recursive: true, force: true });
  }
});

test("a build for an HTTPS API keeps Android's cleartext refusal", async () => {
  const project = await makeTempDir("telephone-computer-loopback-");
  try {
    const { manifest, rules } = await prebuildAndroid(
      project,
      "https://api.telephone.example",
    );
    expect(manifest).not.toContain("networkSecurityConfig");
    expect(rules).toBeUndefined();
  } finally {
    await rm(project, { recursive: true, force: true });
  }
});
