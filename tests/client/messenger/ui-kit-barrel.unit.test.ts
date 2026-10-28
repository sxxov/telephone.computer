import { expect, test } from "bun:test";
import { functionsOf, JOBS, kitModule } from "./ui-kit.support";

// The public API (ui-library.md §5.1, §9.1): `src/ui/index.ts` is the only import path for features and
// routes. It exports every folder's components and the two services, and nothing a screen could style
// with: no theme, no platform, no scales, no `useTheme`.

const FOLDERS = [
  "primitives",
  "controls",
  "lists",
  "fields",
  "overlays",
  "identity",
  "feedback",
  "screens",
  "patterns",
  "domain/chats",
  "domain/conversation",
  "domain/memories",
  "domain/gallery",
];

/** Kit-only parts a folder exports for the kit's own use, never for screens: NativeText, and the services' hosts, which `AppRoot` mounts once. */
const KIT_ONLY = ["NativeText", "DialogHost", "SnackbarHost"];

/** The services a feature calls; their hosts are `AppRoot`'s. */
const SERVICES = ["dialogs", "pickers", "snackbar"];

/** Namespaces of parts a screen composes: the illustration parts. */
const PARTS = ["Art", "Skeleton"];

test("the barrel exports every folder's components and hooks and the services, and nothing else", async () => {
  const barrel = await kitModule("index.ts");
  // `hooks` owns no job, so it is not one of jobs.ts's folders, but its hooks are public.
  const fromFolders = (
    await Promise.all(
      [...FOLDERS, "hooks"].map(async (folder) =>
        functionsOf(await kitModule(`${folder}/index.ts`)),
      ),
    )
  ).flat();
  const expected = [
    ...fromFolders.filter((name) => !KIT_ONLY.includes(name)),
    ...SERVICES,
    ...PARTS,
  ].sort();
  expect(Object.keys(barrel).sort()).toEqual(expected);
  for (const banned of [
    "useTheme",
    "selectTheme",
    "theme",
    "Theme",
    "PLATFORM",
    "SPACING",
    "nativeFont",
  ])
    expect(Object.keys(barrel)).not.toContain(banned);
  expect(typeof barrel.dialogs).toBe("object");
  expect(typeof barrel.snackbar).toBe("object");
  expect(typeof barrel.Art).toBe("object");
  expect(typeof barrel.pickers).toBe("object");
});

test("jobs.ts groups every job by the kit folders, and no component owns two folders' jobs", () => {
  expect(Object.keys(JOBS).sort()).toEqual([...FOLDERS].sort());
  const owners = Object.values(JOBS).flatMap((jobs) =>
    jobs.map((job) => job.owner),
  );
  expect(new Set(owners).size).toBe(owners.length);
  for (const jobs of Object.values(JOBS))
    for (const job of jobs) expect(job.job.length).toBeGreaterThan(0);
});

// RFC §5.1's hooks that exist today; useBottomInset and useListDefaults land with UL-16 and UL-12.
test("the hooks folder exports the kit's hooks that have landed", async () => {
  expect(functionsOf(await kitModule("hooks/index.ts"))).toEqual([
    "useAnnounce",
    "useMinute",
    "useNow",
    "useReducedMotion",
    "useSignOutLook",
  ]);
});
