import { generateKeyPairSync } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadProfile, type Profile } from "../../scripts/deploy/profile";
import type { Io } from "../../scripts/deploy/prompt";
import { makeTempDir } from "./tmp";

// A scripted conversation with the interactive deploy: each answer names what the question must be about, so a test
// fails with the question it got rather than an answer given to the wrong question.

export type Script = readonly (readonly [string | RegExp, string])[];

const plain = (text: string) => text.replace(/\u001b\[\d+m/g, "");

export function scriptedIo(script: r<Script>) {
  const out: string[] = [];
  const asked: { context: string; hidden: boolean }[] = [];
  const pending = [...script];
  let since = 0;
  const io: Io = {
    print: (line) => out.push(plain(line)),
    ask(question, hidden) {
      out.push(plain(question));
      const context = out.slice(since).join("\n");
      since = out.length;
      asked.push({ context, hidden });
      const next = pending.shift();
      if (next === undefined)
        return Promise.reject(new Error(`no scripted answer for:\n${context}`));
      const [about, answer] = next;
      const matches =
        typeof about === "string"
          ? context.includes(about)
          : about.test(context);
      if (!matches)
        return Promise.reject(
          new Error(
            `expected a question about ${String(about)}, got:\n${context}`,
          ),
        );
      return Promise.resolve(answer);
    },
    close: () => undefined,
  };
  return { io, out, asked, pending, text: () => out.join("\n") };
}

/** Answers every question with Enter: each default. */
export const enter = (about: string | r<RegExp>) => [about, ""] as const;

/** A Google service account key file, with a real private key, as the consoles download it. */
export function writeServiceAccount(path: string, email: string) {
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(
    path,
    JSON.stringify({
      type: "service_account",
      project_id: "owner-project",
      private_key_id: "0123",
      private_key: privateKey.export({ format: "pem", type: "pkcs8" }),
      client_email: email,
      token_uri: "https://oauth2.googleapis.com/token",
    }),
  );
}

/** A google-services.json with the app's Android package. */
export function writeGoogleServices(path: string, packageName: string) {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(
    path,
    JSON.stringify({
      project_info: { project_id: "owner-project", project_number: "42" },
      client: [
        {
          client_info: {
            mobilesdk_app_id: "1:42:android:abc",
            android_client_info: { package_name: packageName },
          },
        },
      ],
    }),
  );
}

/** An Apple `.p8` key file (an EC P-256 key in PKCS#8 PEM). */
export function writeP8(path: string) {
  const { privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, privateKey.export({ format: "pem", type: "pkcs8" }));
}

/**
 * A fake `fetch` that answers each URL prefix with a status (401 for a credential in `refused`), and records what it
 * was asked.
 */
export function fakeHttp(
  statuses: r<Record<string, number>>,
  refused: readonly string[] = [],
) {
  const calls: { url: string; authorization: string }[] = [];
  const http = (url: string, init: r<{ headers?: Record<string, string> }>) => {
    const authorization = init.headers?.authorization ?? "";
    calls.push({ url, authorization });
    const prefix = Object.keys(statuses).find((start) => url.startsWith(start));
    const status = refused.some((secret) => authorization.includes(secret))
      ? 401
      : prefix === undefined
        ? 404
        : (statuses[prefix] ?? 404);
    return Promise.resolve(new Response("{}", { status }));
  };
  return { http, calls };
}

/** What the fake toolchain and account print for the read-only commands the deploy makes. */
export const READS: readonly (readonly [string, string])[] = [
  ["git --version", "git version 2.51.0"],
  ["fly version", "fly v0.4.118 darwin/arm64"],
  ["turso --version", "turso version v1.0.11"],
  ["go version", "go version go1.27.1 darwin/arm64"],
  ["gomobile version", "gomobile version +7d8"],
  ["xcodebuild -version", "Xcode 27.1\nBuild version 27B1"],
  ["pod --version", "1.17.0"],
  ["zip -v", "Zip 3.0"],
  ["java -version", ""],
  ["keytool -help", ""],
  ["fly auth whoami", "owner@example.com"],
  ["turso auth whoami", "owner"],
  ["fly orgs list --json", '{"personal":"Owner"}'],
  ["turso org list", "NAME   SLUG\nOwner  owner"],
  [
    "turso group list",
    "NAME        LOCATIONS\nstaging     aws-ap-northeast-1\nproduction  aws-ap-northeast-1",
  ],
  ["fly apps list --json", '[{"Name":"telephone-computer"}]'],
  ["git status --porcelain --untracked-files=no", ""],
];

export async function deployWorkspace() {
  const root = await makeTempDir("deploy-cli-");
  const repo = join(root, "repo");
  const sdk = join(root, "Android/sdk");
  mkdirSync(join(sdk, "ndk/27.1.12297006"), { recursive: true });
  mkdirSync(join(repo, "packages/client/messenger"), { recursive: true });
  writeFileSync(
    join(repo, "packages/client/messenger/app.config.ts"),
    'const config = { version: "0.1.0" };\n',
  );
  writeFileSync(
    join(repo, ".env.example"),
    "EXPO_PUBLIC_SENTRY_DSN_MESSENGER=https://abc123@o1.ingest.us.sentry.io/42\n",
  );
  writeServiceAccount(
    join(root, "Downloads/fcm.json"),
    "push@owner-project.iam.gserviceaccount.com",
  );
  writeGoogleServices(
    join(root, "Downloads/google-services.json"),
    "computer.telephone.messenger",
  );
  return { root, repo, sdk };
}

/** A fresh profile of an environment: what `loadProfile` gives where nothing is saved yet. */
export const freshProfile = (kind: "staging" | "production"): Profile =>
  loadProfile(join(tmpdir(), "deploy-cli-no-profile", kind), kind);
