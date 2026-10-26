import { join } from "node:path";
import { CommandFailed, type Runner, type Spawn } from "./backend/exec";
import { runDeploy } from "./backend/run";
import type { Deps } from "./backend/steps";
import { ensureUploadKey, buildAndroid } from "./apps/android";
import { buildNumberAt, type BuildSettings } from "./apps/common";
import { airDrop, buildIos } from "./apps/ios";
import { confirm, heading, instructions, mark, type Io } from "./prompt";
import { environmentOf, saveProfile, type Profile } from "./profile";
import { androidToolchain } from "./tools";

// The doing half of the deploy: the backend (the same engine as scripts/deploy-staging.ts), the owner's own domains,
// the app builds, and what to do with what was built.

export type ShipDeps = {
  io: r<Io>;
  /** Runs commands: a dry-run runner prints them instead. */
  x: Runner;
  /** Reads only, even in a dry run. */
  reader: Runner;
  /** How the backend engine runs its commands (it makes its own runner, dry or not). */
  spawn: Spawn;
  repo: string;
  home: string;
  secretsDir: string;
  env: r<Record<string, string | undefined>>;
  http: Deps["http"];
  now: () => Date;
};

/** The backend: relay, worker image, API, in that order. False when a step failed. */
export async function shipBackend(
  d: r<ShipDeps>,
  profile: r<Profile>,
): Promise<boolean> {
  heading(d.io, "Backend: relay, worker image and API on Fly and Turso");
  if (
    !(await confirm(
      d.io,
      "Deploy the backend now (No skips to the app builds)?",
      true,
      "deploy-backend",
    ))
  )
    return true;
  const code = await runDeploy({
    args: {
      dryRun: d.x.dryRun,
      only: undefined,
      settings: {
        env: environmentOf(profile),
        repo: d.repo,
        secretsDir: d.secretsDir,
        ownerSecretsDir: join(d.repo, ".secrets"),
        envFile: join(d.repo, ".env"),
        org: profile.flyOrg,
        rev: "HEAD",
        tursoOrg: profile.tursoOrg,
      },
    },
    spawn: d.spawn,
    http: d.http,
    print: (line) => d.io.print(line),
  });
  if (code !== 0)
    d.io.print(
      mark.bad(
        "the backend stopped at the step above; fix what it says and run `npm run deploy` again (done steps are skipped)",
      ),
    );
  return code === 0;
}

/** The owner's own domains: a certificate on each app, and the DNS records to add. */
export async function shipDomains(d: r<ShipDeps>, profile: r<Profile>) {
  const domains = [
    { host: profile.domains.api, app: profile.apps.api },
    { host: profile.domains.relay, app: profile.apps.relay },
  ].filter((domain) => domain.host !== "");
  if (domains.length === 0) return;
  heading(d.io, "Your own domains");
  for (const { host, app } of domains) {
    const listed =
      (await d.reader.run({
        effect: "read",
        argv: ["fly", "certs", "list", "--app", app, "--json"],
        target: { kind: "app", name: app },
      })) ?? "";
    if (!listed.includes(`"${host}"`))
      await d.x.run({
        effect: "change",
        argv: ["fly", "certs", "add", host, "--app", app],
        target: { kind: "app", name: app },
      });
    const records = await d.reader.run({
      effect: "read",
      argv: ["fly", "certs", "setup", host, "--app", app],
      target: { kind: "app", name: app },
    });
    instructions(d.io, `DNS for ${host}`, [
      "Add these records at your domain's DNS host (Fly issues the certificate once they resolve):",
      ...(records ?? "").split("\n").filter((line) => line.trim() !== ""),
    ]);
  }
}

/** Opens AirDrop for the SideStore zip; a failure only means the owner sends it by hand. */
async function offerAirDrop(d: r<ShipDeps>, zip: string) {
  if (
    d.x.dryRun ||
    !(await confirm(
      d.io,
      "Open AirDrop now to send it to your iPhone?",
      true,
      "airdrop",
    ))
  )
    return;
  try {
    await d.x.run(airDrop(zip));
    d.io.print(mark.ok("sent: on the iPhone it is in Files"));
  } catch (error) {
    if (!(error instanceof CommandFailed)) throw error;
    d.io.print(
      mark.warn(
        `AirDrop did not send it (${error.message.split("\n")[0] ?? ""}). In Finder, right-click ${zip} > Share > AirDrop.`,
      ),
    );
  }
}

/** The backend deploys a commit, but the apps build from the working folder: say so when the two differ. */
async function warnUncommitted(d: r<ShipDeps>) {
  const changes = await d.reader.run({
    effect: "local",
    argv: ["git", "status", "--porcelain", "--untracked-files=no"],
  });
  if ((changes ?? "").trim() !== "")
    d.io.print(
      mark.warn(
        "the working folder has changes that are not committed: the apps are built with them, the backend was deployed without them",
      ),
    );
}

/** Builds what the profile asks for; returns the files made. */
export async function shipApps(
  d: r<ShipDeps>,
  profile: wr<Profile>,
): Promise<string[]> {
  const settings: BuildSettings = {
    repo: d.repo,
    secretsDir: d.secretsDir,
    profile,
    outDir: join(d.repo, ".build/deploy", profile.kind),
    buildNumber: buildNumberAt(d.now()),
    toolchain: androidToolchain(d.env, d.home),
  };
  const build = { io: d.io, x: d.x, settings };
  const made: string[] = [];
  if (profile.android !== "skip" || profile.ios !== "skip")
    await warnUncommitted(d);
  if (profile.android !== "skip") {
    heading(d.io, `Android build ${settings.buildNumber}`);
    await ensureUploadKey(build, profile, d.now());
    saveProfile(d.secretsDir, profile);
    made.push(...(await buildAndroid(build)));
  }
  if (profile.ios !== "skip") {
    heading(d.io, `iOS build ${settings.buildNumber}`);
    const upload =
      profile.ios === "paid" &&
      profile.audience === "others" &&
      (await confirm(
        d.io,
        "Upload it to App Store Connect for TestFlight (No keeps the .ipa here)?",
        true,
        "testflight-upload",
      ));
    const files = await buildIos(build, upload);
    if (upload)
      d.io.print(
        mark.ok(
          "uploaded: it shows in App Store Connect > TestFlight after Apple processes it (about 15 minutes)",
        ),
      );
    made.push(...files);
    const zip = files.find((file) => file.endsWith(".zip"));
    if (zip !== undefined) await offerAirDrop(d, zip);
  }
  return made;
}

/** What to do next with what was built. */
export function nextSteps(
  io: r<Io>,
  profile: r<Profile>,
  made: readonly string[],
) {
  heading(io, "Done. What next");
  for (const file of made) io.print(mark.ok(file));
  const steps = [
    ...(profile.android === "apk" || profile.android === "both"
      ? [
          "Android: copy the .apk to the phone and open it (allow installs from that app), or with USB debugging: adb install -r <the .apk>.",
        ]
      : []),
    ...(profile.android === "aab" || profile.android === "both"
      ? [
          "Google Play: Play Console > the app > Test and release > Internal testing > Create new release > upload the .aab (only after the licensing review).",
        ]
      : []),
    ...(profile.ios === "free"
      ? [
          "iPhone: in Files, tap the .zip to unzip it; open SideStore > My Apps > + > pick the .ipa > keep the app extension. First time? deploy/checklist.md, Free Apple account.",
        ]
      : []),
    ...(profile.features.storeBilling
      ? []
      : [
          `Spaces: sign in once in the app, then give yourself a pilot grant: bun --no-env-file scripts/grant-pilot.ts --remote-env .secrets/${profile.kind}/api.env --email <your Google address>`,
        ]),
    "The whole list, with what to check after a deploy: deploy/checklist.md.",
  ];
  instructions(io, "Next", steps);
}
