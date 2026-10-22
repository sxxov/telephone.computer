import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BUILD_TIMEOUT_MS, type Command } from "../backend/exec";
import { openVault } from "../credentials/vault";
import {
  APP_DIR,
  buildEnv,
  connectorBuild,
  outputName,
  prebuild,
  removeGenerated,
  type BuildDeps,
  type BuildSettings,
} from "./common";

// The iOS build. With the paid Apple Developer Program, Xcode archives and signs it for the owner's team with the App
// Store Connect API key (no Apple ID in Xcode) and exports an App Store build, or uploads it to App Store Connect for
// TestFlight. With a free Apple account, the archive is built unsigned and signed ad hoc: the .ipa goes into a .zip that
// AirDrop takes to the iPhone, where SideStore signs it with the owner's Apple ID (deploy/checklist.md, part C).

const WORKSPACE = "ios/telephonecomputer.xcworkspace";
const SCHEME = "telephonecomputer";
const PRODUCT = "telephonecomputer.app";
const AIRDROP_SCRIPT = "scripts/deploy/apps/airdrop.swift";

const archiveCommand = (
  settings: r<BuildSettings>,
  archive: string,
  signing: readonly string[],
): Command => ({
  effect: "local",
  argv: [
    "xcodebuild",
    "-workspace",
    WORKSPACE,
    "-scheme",
    SCHEME,
    "-configuration",
    "Release",
    "-destination",
    "generic/platform=iOS",
    "-archivePath",
    archive,
    ...signing,
    "archive",
  ],
  cwd: APP_DIR,
  env: buildEnv(settings),
  stream: true,
  timeoutMs: BUILD_TIMEOUT_MS,
});

/** No signing at all: SideStore signs the app on the phone. */
const UNSIGNED = [
  "CODE_SIGNING_ALLOWED=NO",
  "CODE_SIGNING_REQUIRED=NO",
  "CODE_SIGN_IDENTITY=",
];

type Team = { team: string; keyId: string; issuer: string; keyPath: string };

function teamOf(secretsDir: string): Team {
  const vault = openVault(secretsDir);
  const read = (key: string) => vault.get(key, ["signing"]);
  return {
    team: read("APPLE_TEAM_ID"),
    keyId: read("ASC_API_KEY_ID"),
    issuer: read("ASC_API_ISSUER_ID"),
    keyPath: read("ASC_API_KEY_PATH"),
  };
}

/** Xcode's automatic signing with the App Store Connect API key: it makes the certificate and profiles itself. */
const apiKeyFlags = (team: r<Team>) => [
  "-allowProvisioningUpdates",
  "-authenticationKeyPath",
  team.keyPath,
  "-authenticationKeyID",
  team.keyId,
  "-authenticationKeyIssuerID",
  team.issuer,
];

/** The export options of an App Store build: exported as an .ipa, or uploaded to App Store Connect. */
function exportOptions(team: string, upload: boolean): string {
  const entries = [
    ["method", "<string>app-store-connect</string>"],
    ["destination", `<string>${upload ? "upload" : "export"}</string>`],
    ["teamID", `<string>${team}</string>`],
    ["signingStyle", "<string>automatic</string>"],
    ["uploadSymbols", "<true/>"],
    ["manageAppVersionAndBuildNumber", "<false/>"],
  ];
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
    '<plist version="1.0">',
    "<dict>",
    ...entries.map(([key, value]) => `  <key>${key}</key>${value}`),
    "</dict>",
    "</plist>",
    "",
  ].join("\n");
}

/** The generated project, its pods, and the connector: the start of both kinds of build. */
async function prepare(d: r<BuildDeps>) {
  await d.x.run(connectorBuild(d.settings, "ios"));
  await d.x.run(prebuild(d.settings, "ios"));
  await d.x.run({
    effect: "local",
    argv: ["pod", "install"],
    cwd: `${APP_DIR}/ios`,
    env: buildEnv(d.settings),
    stream: true,
    timeoutMs: BUILD_TIMEOUT_MS,
  });
}

/** A paid account's build: archived, signed for the team, exported (or uploaded when `upload`). */
async function buildPaid(
  d: r<BuildDeps>,
  work: string,
  upload: boolean,
): Promise<string[]> {
  const team = teamOf(d.settings.secretsDir);
  const archive = join(work, "app.xcarchive");
  await d.x.run(
    archiveCommand(d.settings, archive, [
      ...apiKeyFlags(team),
      `DEVELOPMENT_TEAM=${team.team}`,
      "CODE_SIGN_STYLE=Automatic",
    ]),
  );
  const plist = join(work, "ExportOptions.plist");
  await d.x.act(
    "local",
    `write ${plist} (method app-store-connect, ${upload ? "upload" : "export"})`,
    () => writeFileSync(plist, exportOptions(team.team, upload)),
  );
  const exported = join(work, "export");
  await d.x.run({
    effect: "local",
    argv: [
      "xcodebuild",
      "-exportArchive",
      "-archivePath",
      archive,
      "-exportPath",
      exported,
      "-exportOptionsPlist",
      plist,
      ...apiKeyFlags(team),
    ],
    stream: true,
    timeoutMs: BUILD_TIMEOUT_MS,
  });
  if (upload) return [];
  const ipa = join(d.settings.outDir, outputName(d.settings, "ipa"));
  await d.x.run({
    effect: "local",
    argv: ["ditto", join(exported, `${SCHEME}.ipa`), ipa],
  });
  return [ipa];
}

/**
 * A free account's build: an unsigned archive, its app put in `Payload/` and zipped as an .ipa, and that .ipa zipped
 * again for AirDrop (a .zip lands in Files on the iPhone, where it opens to the .ipa SideStore installs).
 */
async function buildFree(d: r<BuildDeps>, work: string): Promise<string[]> {
  const archive = join(work, "app.xcarchive");
  await d.x.run(archiveCommand(d.settings, archive, UNSIGNED));
  const payload = join(work, "Payload");
  await d.x.act("local", `make ${payload}`, () =>
    mkdirSync(payload, { recursive: true }),
  );
  await d.x.run({
    effect: "local",
    argv: [
      "ditto",
      join(archive, "Products/Applications", PRODUCT),
      join(payload, PRODUCT),
    ],
  });
  // An ad-hoc signature with no entitlements, as SideStore's own release is "fakesigned": SideStore reads entitlements
  // from the signature and replaces it with the owner's (docs/research/2026-10-23T04-06-32.free-apple-account-sidestore.md).
  await d.x.run({
    effect: "local",
    argv: [
      "codesign",
      "--force",
      "--deep",
      "--sign",
      "-",
      join(payload, PRODUCT),
    ],
  });
  const ipa = join(work, outputName(d.settings, "ipa", "-sidestore"));
  await d.x.run({
    effect: "local",
    argv: ["zip", "-qry", ipa, "Payload"],
    cwd: work,
  });
  const zip = join(
    d.settings.outDir,
    outputName(d.settings, "zip", "-sidestore"),
  );
  await d.x.act("local", `make ${d.settings.outDir}`, () =>
    mkdirSync(d.settings.outDir, { recursive: true }),
  );
  await d.x.run({ effect: "local", argv: ["zip", "-qj", zip, ipa] });
  return [zip];
}

/** Opens the Mac's AirDrop sheet with the file, so the owner picks their iPhone. */
export const airDrop = (file: string): Command => ({
  effect: "local",
  argv: ["xcrun", "swift", AIRDROP_SCRIPT, file],
  stream: true,
  timeoutMs: 600_000,
});

/** Builds the iOS app for the profile's Apple account; returns the files made (none when it was uploaded). */
export async function buildIos(
  d: r<BuildDeps>,
  upload: boolean,
): Promise<string[]> {
  const work = d.x.dryRun
    ? "<work>"
    : mkdtempSync(join(tmpdir(), "deploy-ios-"));
  await removeGenerated(d, "ios");
  try {
    await prepare(d);
    return d.settings.profile.ios === "paid"
      ? await buildPaid(d, work, upload)
      : await buildFree(d, work);
  } finally {
    await removeGenerated(d, "ios");
    if (!d.x.dryRun) rmSync(work, { recursive: true, force: true });
  }
}
