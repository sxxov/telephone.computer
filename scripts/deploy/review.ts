import type { Environment } from "./backend/names";
import { confirm, heading, mark, text, type Io } from "./prompt";
import type { Profile } from "./profile";

// What the owner sees before anything is created or spent: the gates only the owner can pass, and the plan.

/** Typed to deploy production: decisions.md keeps production deferred until the owner lifts C70/C71/C73/C80. */
const SPEND_PHRASE = "I approve production spending";
/** Typed before a build goes to anyone else: the connector licensing review is a stop gate. */
const LICENSING_PHRASE = "licensing review done";

/** The production gate. False stops the deploy before anything is created. */
export async function productionGate(io: r<Io>): Promise<boolean> {
  heading(io, "Production is a spending decision");
  for (const line of [
    "docs/requirements/decisions.md keeps production deferred: C70, C71, C73 and C80 still hold for it (C133 lifted them for staging only).",
    "Going on creates paid Fly machines (about US$19 to 21 a month) and Turso databases (free plan, or US$4.99 a month), and the API spends on OpenAI with your key.",
    "Only you, the owner, can decide this. Record it in decisions.md (deploy/checklist.md, step 1) so agents know production is allowed.",
  ])
    io.print(mark.warn(line));
  const typed = await text(
    io,
    `To go on, type exactly: ${SPEND_PHRASE} (Enter stops)`,
    { fallback: "" },
  );
  if (typed === SPEND_PHRASE) return true;
  io.print(mark.bad("stopped: nothing was created"));
  return false;
}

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
  const typed = await text(
    io,
    `If it is done, type: ${LICENSING_PHRASE} (Enter keeps the builds for your own devices)`,
    { fallback: "" },
  );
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
    `Turso organization ${profile.tursoOrg}, group ${profile.tursoGroup}: databases ${Object.values(env.databases).join(", ")}`,
    `The app calls ${env.origins.api}; push registrations go to ${env.origins.relay}`,
    `Features: invite emails ${profile.features.email ? "on" : "off"}, store billing ${profile.features.storeBilling ? `on (${profile.storeSlots} slots)` : "off (pilot grants)"}`,
    `Builds: ${buildsLine(profile)}, for ${profile.audience === "own" ? "your own devices" : "testers and the stores"}`,
    "Each step skips what already exists, so running this again is safe.",
  ])
    io.print(mark.info(line));
  return confirm(io, "Go ahead?", true);
}
