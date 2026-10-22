import { existsSync, statfsSync } from "node:fs";
import { join } from "node:path";
import { CommandFailed, type Runner } from "./backend/exec";
import { mark, type Io } from "./prompt";

// What this Mac needs before anything runs: the tools for each part (backend, Android, iOS), with the command that
// installs each one, enough free disk for the native builds, and the owner's own Fly and Turso logins. Nothing here
// installs a tool or logs in: the owner does that, and the check runs again.

export type Part = "backend" | "android" | "ios";

type Tool = {
  name: string;
  argv: readonly string[];
  parts: readonly Part[];
  /** What the version output must show, when a particular version is pinned. */
  version?: RegExp;
  install: string;
};

const TOOLS: readonly Tool[] = [
  {
    name: "git",
    argv: ["git", "--version"],
    parts: ["backend", "android", "ios"],
    install: "xcode-select --install",
  },
  {
    name: "flyctl 0.4.108 or later",
    argv: ["fly", "version"],
    parts: ["backend"],
    version: /v0\.(?:4\.(?:10[89]|1[1-9]\d|[2-9]\d\d)|[5-9]\.)/,
    install: "brew install flyctl",
  },
  {
    name: "turso CLI",
    argv: ["turso", "--version"],
    parts: ["backend"],
    install: "brew install tursodatabase/tap/turso",
  },
  {
    name: "Go 1.27.1 (the connectors are pinned to it)",
    argv: ["go", "version"],
    parts: ["android", "ios"],
    version: /go1\.27\.1\b/,
    install:
      "download go1.27.1 from https://go.dev/dl/ and put it first on PATH",
  },
  {
    name: "gomobile",
    argv: ["gomobile", "version"],
    parts: ["android", "ios"],
    install:
      "go install golang.org/x/mobile/cmd/gomobile@latest && gomobile init",
  },
  {
    name: "Xcode 26 or later",
    argv: ["xcodebuild", "-version"],
    parts: ["ios"],
    version: /Xcode (?:2[6-9]|[3-9]\d)\./,
    install:
      "install Xcode from the App Store, open it once, then run: sudo xcode-select -s /Applications/Xcode.app",
  },
  {
    name: "CocoaPods",
    argv: ["pod", "--version"],
    parts: ["ios"],
    install: "brew install cocoapods",
  },
  {
    name: "zip",
    argv: ["zip", "-v"],
    parts: ["ios"],
    install: "it ships with macOS",
  },
  {
    name: "Java (JDK 17 or later)",
    argv: ["java", "-version"],
    parts: ["android"],
    install:
      "install Android Studio (it bundles a JDK) from https://developer.android.com/studio",
  },
  {
    name: "keytool",
    argv: ["keytool", "-help"],
    parts: ["android"],
    install: "it comes with the JDK above",
  },
];

/** Free disk each native build needs while it runs (plan064's UL-07b blocker measured about 7.5 and 6.5 GiB). */
const FREE_GIB: Record<Exclude<Part, "backend">, number> = {
  ios: 8,
  android: 7,
};
const GIB = 1024 ** 3;

/** The Android SDK, NDK and JDK the builds use: the owner's own settings, or Android Studio's defaults. */
export function androidToolchain(
  env: r<Record<string, string | undefined>>,
  home: string,
): Record<string, string> {
  const sdk = env.ANDROID_HOME ?? join(home, "Library/Android/sdk");
  return {
    ANDROID_HOME: sdk,
    ANDROID_NDK_HOME: env.ANDROID_NDK_HOME ?? join(sdk, "ndk/27.1.12297006"),
    JAVA_HOME:
      env.JAVA_HOME ??
      "/Applications/Android Studio.app/Contents/jbr/Contents/Home",
  };
}

export type ToolDeps = {
  io: r<Io>;
  x: Runner;
  home: string;
  env: r<Record<string, string | undefined>>;
  /** Free bytes on the disk that holds the repository, replaceable for tests. */
  freeBytes: () => number;
};

export const freeBytesAt = (path: string) => () => {
  const stats = statfsSync(path);
  return stats.bavail * stats.bsize;
};

/** Runs a tool's version command; false when it is missing or answers with the wrong version. */
async function present(d: r<ToolDeps>, tool: r<Tool>): Promise<boolean> {
  try {
    const output = await d.x.run({
      effect: "local",
      argv: tool.argv,
      timeoutMs: 30_000,
    });
    return tool.version === undefined || tool.version.test(output ?? "");
  } catch (error) {
    if (error instanceof CommandFailed) return false;
    throw error;
  }
}

/** Each missing tool, with how to install it; an empty list when every part can run. */
async function missingTools(
  d: r<ToolDeps>,
  parts: readonly Part[],
): Promise<string[]> {
  const problems: string[] = [];
  for (const tool of TOOLS.filter((t) =>
    t.parts.some((p) => parts.includes(p)),
  ))
    if (!(await present(d, tool)))
      problems.push(`${tool.name}: ${tool.install}`);
  if (parts.includes("android")) {
    const chain = androidToolchain(d.env, d.home);
    if (!existsSync(chain.ANDROID_HOME ?? ""))
      problems.push(
        `Android SDK at ${chain.ANDROID_HOME}: install Android Studio and its SDK`,
      );
    if (!existsSync(chain.ANDROID_NDK_HOME ?? ""))
      problems.push(
        `Android NDK 27.1.12297006: Android Studio > Settings > SDK Manager > SDK Tools > NDK (Side by side), version 27.1.12297006`,
      );
  }
  for (const part of parts)
    if (part !== "backend" && d.freeBytes() < FREE_GIB[part] * GIB)
      problems.push(
        `about ${FREE_GIB[part]} GiB free disk for the ${part} build (${(d.freeBytes() / GIB).toFixed(1)} GiB free now)`,
      );
  return problems;
}

/** Prints the result; true when nothing is missing. */
export async function reportTools(d: r<ToolDeps>, parts: readonly Part[]) {
  const problems = await missingTools(d, parts);
  if (problems.length === 0)
    d.io.print(mark.ok(`everything for ${parts.join(", ")} is installed`));
  for (const problem of problems) d.io.print(mark.bad(problem));
  return problems.length === 0;
}

/** Which account a CLI is logged in to, or undefined when it is not. */
export async function whoami(
  x: Runner,
  tool: "fly" | "turso",
): Promise<string | undefined> {
  try {
    const output = await x.run({
      effect: "read",
      argv: [tool, "auth", "whoami"],
    });
    const account = (output ?? "").trim().split("\n").pop()?.trim() ?? "";
    return account === "" ? undefined : account;
  } catch (error) {
    if (error instanceof CommandFailed) return undefined;
    throw error;
  }
}
