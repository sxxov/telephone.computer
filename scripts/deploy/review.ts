import type { Environment } from "./backend/names";
import { announce, confirm, heading, mark, text, type Io } from "./prompt";
import type { Profile } from "./profile";

// What the owner sees before anything is created or spent: the licensing gate, and the plan.

/** Typed before a build goes to anyone else: the connector licensing review is a stop gate. */
const LICENSING_PHRASE = "licensing review done";

/**
 * The licensing gate (docs/requirements/connector-licensing.md L03–L06, C75): no build goes beyond the owner's own
 * devices before the review. Without the phrase the builds stay on this Mac and nothing is uploaded.
 */
export async function licensingGate(io: r<Io>, profile: wr<Profile>) {
  if (profile.audience !== "others") return;
  heading(io, "Before the app goes to anyone else");
  io.print(
    mark.warn(
      "The connectors are licensed code (mautrix, AGPL/MPL). Before any tester or store gets a build, the source and notice review in docs/requirements/connector-licensing.md (L03 to L06) must be done.",
    ),
  );
  const question = `If it is done, type: ${LICENSING_PHRASE} (Enter keeps the builds for your own devices)`;
  // Only its own flag types the phrase: `--yes` never does, so unattended builds stay on this Mac.
  const done = io.auto?.flag("licensing-review-done") === true;
  if (done) announce(io, question, LICENSING_PHRASE, "--licensing-review-done");
  const typed = done
    ? LICENSING_PHRASE
    : await text(io, question, {
        fallback: "",
        flag: "licensing-review-done",
      });
  if (typed !== LICENSING_PHRASE) {
    profile.audience = "own";
    io.print(mark.info("builds stay on this Mac; nothing is uploaded"));
  }
}

function buildsLine(profile: r<Profile>): string {
  const ios = {
    paid: "iOS signed for your Apple team",
    free: "iOS for SideStore (free Apple account)",
    skip: "",
  }[profile.ios];
  const android = {
    apk: "Android APK",
    aab: "Android AAB for Google Play",
    both: "Android APK and AAB",
    skip: "",
  }[profile.android];
  const parts = [ios, android].filter((part) => part !== "");
  return parts.length === 0 ? "no app builds" : parts.join("; ");
}

/** The plan, and the owner's go-ahead. */
export async function reviewPlan(
  io: r<Io>,
  profile: r<Profile>,
  env: r<Environment>,
  dryRun: boolean,
): Promise<boolean> {
  heading(
    io,
    `The plan for ${profile.kind}${dryRun ? " (dry run: nothing is created or built)" : ""}`,
  );
  for (const line of [
    `Fly organization ${profile.flyOrg}, region ${profile.region}: apps ${Object.values(env.apps).join(", ")}`,
    `Machines of these apps that run outside ${env.region} are moved there: the same number start in ${env.region} and pass their health checks, then the others are destroyed`,
    `Turso organization ${profile.tursoOrg}, group ${profile.tursoGroup}: databases ${Object.values(env.databases).join(", ")}`,
    `The app calls ${env.origins.api}; push registrations go to ${env.origins.relay}`,
    `Features: invite emails ${profile.features.email ? "on" : "off"}, store billing ${profile.features.storeBilling ? `on (${profile.storeSlots} slots)` : "off (pilot grants)"}`,
    `Builds: ${buildsLine(profile)}, for ${profile.audience === "own" ? "your own devices" : "testers and the stores"}`,
    "Each step skips what already exists, so running this again is safe.",
  ])
    io.print(mark.info(line));
  return confirm(io, "Go ahead?", true, "go-ahead");
}
