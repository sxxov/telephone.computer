import { type } from "arktype";
import { createPrivateKey } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseEnvFile } from "../../owner-run/stack-env";
import type { Credential, CredentialContext } from "./types";

// Google: the OAuth client ids of Sign in with Google (C126), the Firebase project's FCM service account for Android
// push (C110) and its google-services.json for the Android build. The ids are public identifiers; the service account
// key is a secret.

export const PACKAGE_NAME = "computer.telephone.messenger";
const CLIENT_ID = /^[0-9]+-[a-z0-9]+\.apps\.googleusercontent\.com$/;

const ServiceAccount = type({
  type: "'service_account'",
  project_id: "string > 0",
  client_email: "string.email",
  private_key: "string > 0",
});

const GoogleServices = type({
  project_info: { project_id: "string > 0" },
  client: type({
    client_info: {
      android_client_info: { package_name: "string" },
    },
  }).array(),
});

function parsed(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch (error) {
    if (error instanceof SyntaxError) return undefined;
    throw error;
  }
}

/** Why the text is not a Google service account key, or undefined when it is one. */
export function serviceAccountProblem(text: string): string | undefined {
  const account = ServiceAccount(parsed(text));
  if (account instanceof type.errors)
    return "not a Google service account key (a JSON file with type service_account)";
  try {
    createPrivateKey(account.private_key);
  } catch (error) {
    if (error instanceof Error) return "its private_key does not parse";
    throw error;
  }
  return undefined;
}

export function describeServiceAccount(text: string): string {
  const account = ServiceAccount(parsed(text));
  return account instanceof type.errors
    ? "a service account key"
    : `${account.client_email} (project ${account.project_id})`;
}

/** A file the owner already keeps in the main checkout's `.secrets/`, offered before asking for another. */
function ownerFile(context: r<CredentialContext>, name: string) {
  const path = join(context.repo, ".secrets", name);
  return existsSync(path)
    ? { value: readFileSync(path, "utf8"), where: `.secrets/${name}`, path }
    : undefined;
}

/** A key of the owner's `.env`, offered before asking. */
function fromEnvFile(context: r<CredentialContext>, key: string) {
  const path = join(context.repo, ".env");
  if (!existsSync(path)) return undefined;
  const value = parseEnvFile(readFileSync(path, "utf8"))[key] ?? "";
  return value === "" ? undefined : { value, where: `.env (${key})` };
}

const consoleSteps = [
  "Open https://console.cloud.google.com/auth/overview and pick the Firebase project (the one that sends Android pushes).",
  "First time only: Branding — app name telephone.computer and a support email; Audience — External. While it is in Testing only listed test users can sign in; press Publish app before real users come.",
];

export const GOOGLE_CREDENTIALS: readonly Credential[] = [
  {
    key: "EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID",
    places: ["app"],
    title: "Google OAuth web client id",
    why: "Sign in with Google on both phones asks Google for a token for this client, and the API accepts only tokens for it. Without it there is no Google sign-in.",
    need: () => "required",
    input: "text",
    guide: () => [
      ...consoleSteps,
      "Clients > Create client > Application type: Web application > name telephone.computer web > Create.",
      "Copy the Client ID (it ends in .apps.googleusercontent.com) and paste it below.",
    ],
    problem: (value) =>
      CLIENT_ID.test(value)
        ? undefined
        : "a client id looks like 1234-abc.apps.googleusercontent.com",
    describe: (value) => value,
    found: (context) =>
      fromEnvFile(context, "EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID"),
  },
  {
    key: "EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID",
    places: ["app"],
    title: "Google OAuth iOS client id",
    why: "Sign in with Google on the iPhone. A free Apple account build has no Sign in with Apple, so this is its only sign-in.",
    need: (profile) => (profile.ios === "skip" ? "unused" : "required"),
    input: "text",
    guide: () => [
      ...consoleSteps,
      `Clients > Create client > Application type: iOS > bundle ID ${PACKAGE_NAME} > Create.`,
      "Copy the Client ID and paste it below.",
    ],
    problem: (value, context) =>
      !CLIENT_ID.test(value)
        ? "a client id looks like 1234-abc.apps.googleusercontent.com"
        : value === context.saved("EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID")
          ? "this is the web client id; the iOS client is a different one"
          : undefined,
    describe: (value) => value,
    found: (context) =>
      fromEnvFile(context, "EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID"),
  },
  {
    key: "FCM_SERVICE_ACCOUNT",
    places: ["relay"],
    title: "Firebase service account key (Android push)",
    why: "The relay sends Android pushes through Firebase Cloud Messaging with it (C110). Without it Android gets no notifications.",
    need: () => "required",
    input: "json",
    guide: () => [
      "Open https://console.firebase.google.com and pick the project (create one named telephone-computer if you have none).",
      "Project settings (gear) > Service accounts > Generate new private key > Generate key. A .json file downloads.",
      "Drag that file into this window (or type its path) and press Enter. Keep the file private; it is copied into .secrets/.",
    ],
    problem: serviceAccountProblem,
    describe: describeServiceAccount,
    found: (context) =>
      ownerFile(context, "google-fcm-service-account-key.json"),
  },
  {
    key: "TELEPHONE_GOOGLE_SERVICES_JSON",
    places: ["app"],
    title: "google-services.json (Android app's Firebase config)",
    why: "The Android build registers for pushes with it. Without it the Android app has no push.",
    need: (profile) => (profile.android === "skip" ? "unused" : "required"),
    input: "copy",
    fileName: "google-services.json",
    guide: () => [
      "Open https://console.firebase.google.com, the same project as the service account.",
      `Project settings > General > Your apps > Add app > Android > package name ${PACKAGE_NAME} > Register app.`,
      "Download google-services.json, then drag it into this window (or type its path) and press Enter.",
    ],
    problem: (text) => {
      const config = GoogleServices(parsed(text));
      if (config instanceof type.errors)
        return "not a google-services.json file";
      return config.client.some(
        (client) =>
          client.client_info.android_client_info.package_name === PACKAGE_NAME,
      )
        ? undefined
        : `it has no Android app ${PACKAGE_NAME}: add it in Firebase and download the file again`;
    },
    describe: (text) => {
      const config = GoogleServices(parsed(text));
      return config instanceof type.errors
        ? "google-services.json"
        : `Firebase project ${config.project_info.project_id}`;
    },
    found: (context) => ownerFile(context, "google-services.json"),
  },
];
