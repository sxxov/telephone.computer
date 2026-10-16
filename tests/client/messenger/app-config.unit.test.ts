import { expect, test } from "bun:test";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

// The sign-in config plugins (C126) and the store billing plugin (C129): they carry no secrets, and the config still builds with the
// Google client ids unset.

const messenger = fileURLToPath(
  new URL("../../../packages/client/messenger/", import.meta.url),
);

type ExpoConfig = {
  ios?: { usesAppleSignIn?: boolean };
  plugins?: unknown[];
};

let loads = 0;

/** The app's config as Expo reads it with the given iOS client id in the environment. */
async function loadConfig(
  iosClientId: string | undefined,
): Promise<ExpoConfig> {
  const key = "EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID";
  const previous = process.env[key];
  if (iosClientId === undefined) delete process.env[key];
  else process.env[key] = iosClientId;
  try {
    loads += 1;
    // A new query string is a new module, so the config is evaluated again.
    const module = (await import(
      `${join(messenger, "app.config.ts")}?load=${String(loads)}`
    )) as { default: ExpoConfig };
    return module.default;
  } finally {
    if (previous === undefined) delete process.env[key];
    else process.env[key] = previous;
  }
}

function googlePlugin(config: r<ExpoConfig>): unknown {
  return config.plugins?.find(
    (plugin: unknown) =>
      Array.isArray(plugin) && plugin[0] === "react-native-nitro-google-signin",
  );
}

test("the config adds the Apple entitlement plugin and Google's, whose URL scheme is the reversed iOS client id", async () => {
  const config = await loadConfig("1234-abcd.apps.googleusercontent.com");
  expect(config.ios?.usesAppleSignIn).toBe(true);
  expect(config.plugins).toContain("expo-apple-authentication");
  expect(googlePlugin(config)).toEqual([
    "react-native-nitro-google-signin",
    { iosUrlScheme: "com.googleusercontent.apps.1234-abcd" },
  ]);
});

test("with the client ids unset the config builds, and Google gets a scheme nothing returns to", async () => {
  for (const unset of [undefined, ""]) {
    const config = await loadConfig(unset);
    expect(config.plugins).toContain("expo-apple-authentication");
    expect(googlePlugin(config)).toEqual([
      "react-native-nitro-google-signin",
      { iosUrlScheme: "com.googleusercontent.apps.not-configured" },
    ]);
  }
});

test("a malformed iOS client id fails the config instead of building a wrong scheme", async () => {
  for (const malformed of ["not-a-client-id", ".apps.googleusercontent.com"])
    await expect(loadConfig(malformed)).rejects.toThrow(
      "EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID must look like",
    );
});

test("the sign-in plugins take no secret", async () => {
  const config = await loadConfig("1234-abcd.apps.googleusercontent.com");
  const google = googlePlugin(config);
  expect(Array.isArray(google) && Object.keys(google[1] as object)).toEqual([
    "iosUrlScheme",
  ]);
});

test("the config adds the store billing plugin (C129), which takes no option and so no secret", async () => {
  const config = await loadConfig(undefined);
  expect(config.plugins).toContain("expo-iap");
});
