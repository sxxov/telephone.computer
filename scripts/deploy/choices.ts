import { choose, confirm, mark, text, type Io } from "./prompt";
import { slotsProblem } from "./rules";
import type { Profile } from "./profile";

// The owner's choices that decide everything after them: how each app is signed and shipped, who the builds are for,
// and which optional features are on. Each starts from the saved answer.

/** What a free Apple account build loses, said before the owner picks it (deploy/checklist.md has the detail). */
const FREE_ACCOUNT_EFFECTS = [
  "No push notifications: Apple gives push only to paid accounts. iOS has no push yet anyway (it waits for the paid program, C112).",
  "No Sign in with Apple: the build leaves the button out, so the iPhone signs in with Google only.",
  "No in-app purchases: the stores cannot sell to it, so Spaces use pilot grants (scripts/grant-pilot.ts).",
  "SideStore must re-sign the app every 7 days (it does so in the background with LocalDevVPN on); an expired app will not open until it is refreshed, and its data stays.",
  "At most 3 sideloaded apps per iPhone, SideStore included, and 10 new App IDs a week (this app and its Live Activity widget take 2).",
  "SideStore renames the app computer.telephone.messenger.<your team id>; keep that default so the real id stays free for the paid account later.",
  "Only for your own devices: a free account cannot give the app to anyone else.",
];

export async function chooseApps(io: r<Io>, profile: wr<Profile>) {
  profile.ios = await choose(
    io,
    "How will the iOS app be signed?",
    [
      {
        value: "free",
        label: "Free Apple account — install on my own iPhone with SideStore",
      },
      {
        value: "paid",
        label:
          "Apple Developer Program (US$99 a year) — TestFlight and the App Store",
      },
      { value: "skip", label: "Do not build iOS this time" },
    ],
    profile.ios,
    "ios",
  );
  if (profile.ios === "free") {
    io.print(mark.warn("A free Apple account build:"));
    for (const effect of FREE_ACCOUNT_EFFECTS) io.print(`      - ${effect}`);
  }
  profile.android = await choose(
    io,
    "What should the Android build make?",
    [
      { value: "apk", label: "An APK to install directly on my phones" },
      { value: "aab", label: "An app bundle (AAB) to upload to Google Play" },
      { value: "both", label: "Both" },
      { value: "skip", label: "Do not build Android this time" },
    ],
    profile.android,
    "android",
  );
  const sharable = profile.ios === "paid" || profile.android !== "apk";
  profile.audience = sharable
    ? await choose(
        io,
        "Who are these builds for?",
        [
          {
            value: "own",
            label:
              "Only my own devices (builds stay on this Mac; nothing is uploaded)",
          },
          {
            value: "others",
            label:
              "Testers or the public (TestFlight, Play testing, the stores)",
          },
        ],
        profile.audience,
        "audience",
      )
    : "own";
  if (!sharable && io.auto?.flag("audience") === "others")
    io.print(
      mark.warn(
        "--audience others is ignored: an APK and a free Apple account build are only for your own devices",
      ),
    );
}

export async function chooseFeatures(io: r<Io>, profile: wr<Profile>) {
  profile.features.email = await confirm(
    io,
    "Send invite emails (needs a Resend account and a domain you own)?",
    profile.features.email,
    "invite-emails",
  );
  const stores =
    profile.ios === "paid" ||
    profile.android === "aab" ||
    profile.android === "both";
  profile.features.storeBilling =
    stores &&
    (await confirm(
      io,
      "Sell plans through the App Store / Google Play (the store consoles must be set up first, deploy/stores.md)?",
      profile.features.storeBilling,
      "store-billing",
    ));
  if (!stores && io.auto?.flag("store-billing") === true)
    io.print(
      mark.warn(
        "--store-billing is ignored: the stores sell only with --ios paid or an Android bundle (--android aab or both)",
      ),
    );
  if (profile.features.storeBilling) {
    const slots = await text(
      io,
      "How many store slots did you create (1 to 5)?",
      {
        fallback: String(Math.max(1, profile.storeSlots)),
        problem: slotsProblem,
        flag: "store-slots",
      },
    );
    profile.storeSlots = Number(slots);
  } else profile.storeSlots = 0;
  profile.features.iosPush =
    profile.ios === "paid" &&
    (await confirm(
      io,
      "Set up the APNs key for iOS push now (the iOS app does not use it yet; the relay will be ready)?",
      profile.features.iosPush,
      "ios-push",
    ));
}
