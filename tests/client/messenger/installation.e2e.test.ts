import { makeTempDir } from "../../support/tmp.js";
import { expect, test } from "bun:test";
import { realpathSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const repository = fileURLToPath(new URL("../../../", import.meta.url));
const helperModule = new URL(
  "../../../packages/client/messenger/src/data/installation.ts",
  import.meta.url,
).href;
const secureStoreModule = realpathSync(
  join(
    repository,
    "packages/client/messenger/node_modules/expo-secure-store/build/SecureStore.js",
  ),
);
const cryptoModule = realpathSync(
  join(
    repository,
    "packages/client/messenger/node_modules/expo-crypto/build/Crypto.js",
  ),
);

const scenarios = [
  "existing",
  "concurrent-create",
  "malformed",
  "malformed-newline",
  "unavailable-retry",
  "get-error-retry",
  "set-error-retry",
  "readback-mismatch-retry",
  "readback-null-retry",
  "forget-after-revocation",
] as const;

function childProgram(scenario: (typeof scenarios)[number]): string {
  return `
import { expect, mock, test } from "bun:test";

const secureStoreSpecifier = ${JSON.stringify(secureStoreModule)};
const cryptoSpecifier = ${JSON.stringify(cryptoModule)};
const helperSpecifier = ${JSON.stringify(helperModule)};
const scenario = ${JSON.stringify(scenario)};
const installationKey = "telephone-computer_installation-id_v1";
const firstUUID = "123e4567-e89b-42d3-a456-426614174000";
const secondUUID = "987fcdeb-51a2-4abc-8def-0123456789ab";
type Options = { keychainAccessible?: number; requireAuthentication?: boolean };
const state = {
  available: true,
  value: scenario === "existing" ? firstUUID : scenario === "forget-after-revocation" ? secondUUID : scenario === "malformed" ? "not-an-id" : scenario === "malformed-newline" ? firstUUID + "\\n" : null as string | null,
  availabilityCalls: 0,
  getCalls: 0,
  setCalls: 0,
  uuidCalls: 0,
  readKeys: [] as string[],
  writeKeys: [] as string[],
  readOptions: [] as Options[],
  writeOptions: [] as Options[],
  deleteKeys: [] as string[],
  deleteOptions: [] as Options[],
  getFailure: scenario === "get-error-retry",
  setFailure: scenario === "set-error-retry",
  readbackFailure: scenario === "readback-mismatch-retry" || scenario === "readback-null-retry",
};

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done: (value: T) => void) => { resolve = done; });
  return { promise, resolve };
}

const initialReadStarted = deferred<void>();
const releaseInitialRead = deferred<void>();
const setStarted = deferred<void>();
const releaseSet = deferred<void>();
const readbackStarted = deferred<void>();
const releaseReadback = deferred<void>();
const secureStore = {
  AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 73,
  async isAvailableAsync(): Promise<boolean> {
    state.availabilityCalls++;
    return state.available;
  },
  async getItemAsync(key: r<string>, options: r<Options>): Promise<string | null> {
    state.getCalls++;
    state.readKeys.push(key);
    state.readOptions.push({ ...options });
    if (scenario === "concurrent-create" && state.value === null) {
      initialReadStarted.resolve();
      await releaseInitialRead.promise;
      return null;
    }
    if (state.getFailure) {
      state.getFailure = false;
      throw new Error("synthetic protected read failure");
    }
    if (state.readbackFailure && state.value !== null) {
      state.readbackFailure = false;
      if (scenario === "readback-null-retry") return null;
      return secondUUID;
    }
    if (scenario === "concurrent-create" && state.value !== null) {
      readbackStarted.resolve();
      await releaseReadback.promise;
    }
    return state.value;
  },
  async setItemAsync(key: r<string>, value: r<string>, options: r<Options>): Promise<void> {
    state.setCalls++;
    state.writeKeys.push(key);
    state.writeOptions.push({ ...options });
    if (state.setFailure) {
      state.setFailure = false;
      throw new Error("synthetic protected write failure");
    }
    if (scenario === "concurrent-create") {
      setStarted.resolve();
      await releaseSet.promise;
    }
    state.value = value;
  },
  async deleteItemAsync(key: r<string>, options: r<Options>): Promise<void> {
    state.deleteKeys.push(key);
    state.deleteOptions.push({ ...options });
    state.value = null;
  },
};
const crypto = {
  randomUUID(): string {
    state.uuidCalls++;
    return state.uuidCalls === 1 ? firstUUID : secondUUID;
  },
};
mock.module(secureStoreSpecifier, () => secureStore);
mock.module(cryptoSpecifier, () => crypto);
const { getInstallationId, forgetInstallationId } = await import(helperSpecifier);

test("installation helper scenario", async () => {
  if (scenario === "existing") {
    expect(await getInstallationId()).toBe(firstUUID);
    expect(await getInstallationId()).toBe(firstUUID);
    expect(state.availabilityCalls).toBe(1);
    expect(state.getCalls).toBe(1);
    expect(state.uuidCalls).toBe(0);
    expect(state.setCalls).toBe(0);
  } else if (scenario === "concurrent-create") {
    const first = getInstallationId();
    await initialReadStarted.promise;
    const second = getInstallationId();
    releaseInitialRead.resolve();
    await setStarted.promise;
    const third = getInstallationId();
    releaseSet.resolve();
    await readbackStarted.promise;
    const fourth = getInstallationId();
    releaseReadback.resolve();
    expect(await Promise.all([first, second, third, fourth])).toEqual([
      firstUUID, firstUUID, firstUUID, firstUUID,
    ]);
    expect(state.availabilityCalls).toBe(1);
    expect(state.getCalls).toBe(2);
    expect(state.uuidCalls).toBe(1);
    expect(state.setCalls).toBe(1);
    expect(state.value).toBe(firstUUID);
  } else if (scenario === "malformed" || scenario === "malformed-newline") {
    await expect(getInstallationId()).rejects.toThrow();
    expect(state.getCalls).toBe(1);
    expect(state.uuidCalls).toBe(0);
    expect(state.setCalls).toBe(0);
    expect(state.value).toBe(scenario === "malformed" ? "not-an-id" : firstUUID + "\\n");
  } else if (scenario === "unavailable-retry") {
    state.available = false;
    await expect(getInstallationId()).rejects.toThrow();
    expect(state.getCalls).toBe(0);
    state.available = true;
    expect(await getInstallationId()).toBe(firstUUID);
    expect(state.uuidCalls).toBe(1);
    expect(state.setCalls).toBe(1);
  } else if (scenario === "get-error-retry") {
    await expect(getInstallationId()).rejects.toThrow();
    expect(state.setCalls).toBe(0);
    expect(await getInstallationId()).toBe(firstUUID);
    expect(state.getCalls).toBe(3);
    expect(state.uuidCalls).toBe(1);
    expect(state.setCalls).toBe(1);
  } else if (scenario === "set-error-retry") {
    await expect(getInstallationId()).rejects.toThrow();
    expect(state.value).toBeNull();
    expect(await getInstallationId()).toBe(secondUUID);
    expect(state.getCalls).toBe(3);
    expect(state.uuidCalls).toBe(2);
    expect(state.setCalls).toBe(2);
  } else if (scenario === "readback-mismatch-retry" || scenario === "readback-null-retry") {
    await expect(getInstallationId()).rejects.toThrow();
    expect(state.value).toBe(firstUUID);
    expect(await getInstallationId()).toBe(firstUUID);
    expect(state.uuidCalls).toBe(1);
    expect(state.setCalls).toBe(1);
    expect(state.getCalls).toBe(3);
  } else if (scenario === "forget-after-revocation") {
    // A revoked phone forgets its id; the next read creates a fresh one, so it registers as a new device.
    expect(await getInstallationId()).toBe(secondUUID);
    await forgetInstallationId();
    expect(state.deleteKeys).toEqual([installationKey]);
    expect(state.value).toBeNull();
    expect(await getInstallationId()).toBe(firstUUID);
    expect(await getInstallationId()).toBe(firstUUID);
    expect(state.uuidCalls).toBe(1);
    expect(state.setCalls).toBe(1);
  }

  for (const key of state.readKeys.concat(state.writeKeys, state.deleteKeys)) {
    expect(key).toBe(installationKey);
  }
  for (const options of state.readOptions.concat(state.writeOptions, state.deleteOptions)) {
    expect(options.keychainAccessible).toBe(73);
    expect(options.requireAuthentication ?? false).toBe(false);
  }
});
`;
}

async function runIsolatedScenario(
  scenario: (typeof scenarios)[number],
): Promise<void> {
  const directory = await makeTempDir("telephone-computer-installation-test-");
  const script = join(directory, "installation.test.ts");
  try {
    writeFileSync(script, childProgram(scenario));
    const child = Bun.spawn([process.execPath, "test", script], {
      stdout: "pipe",
      stderr: "pipe",
    });
    const [exitCode, stdout, stderr] = await Promise.all([
      child.exited,
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
    ]);
    if (exitCode !== 0) {
      throw new Error(
        `isolated ${scenario} test failed (exit ${exitCode})\n${stdout}\n${stderr}`,
      );
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

for (const scenario of scenarios) {
  // spawns Bun test; Bun's 5 s default is not part of the behaviour under test
  test(`protected installation ID: ${scenario}`, async () => {
    await runIsolatedScenario(scenario);
  }, 30_000);
}
