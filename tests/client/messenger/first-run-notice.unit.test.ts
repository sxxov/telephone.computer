import { expect, test } from "bun:test";
import "./ui.support";
import { barButton } from "./form-rows.support";
import { call } from "./space-native.support";
import { draw, env, loadSource, pressable, useThemeKind } from "./ui.support";
import {
  decideEntry,
  entryProgress,
  firstRun,
} from "../../../packages/client/messenger/src/features/auth/first-run";
import {
  endedWithSpace,
  finishedRecord,
  visited,
  type FirstRunRecord,
  type RecordedStep,
} from "../../../packages/client/messenger/src/features/auth/first-run-record";
import {
  FirstRunRecordStore,
  type FirstRunPersistence,
} from "../../../packages/client/messenger/src/features/auth/first-run-store";

// The first run keeps that it ended by going to create a Space (BP-05, C134), so
// the new Space can show the first run's notice about monthly usage and the
// gift, once, even after the app was killed in between.

const ORIGIN = "https://api.test";
const FirstSpaceScreen = await loadSource(
  "features/auth/screens/FirstSpaceScreen.tsx",
  "FirstSpaceScreen",
);

/** The local database as the store sees it: one record for the origin. */
function memory(kept?: r<FirstRunRecord>) {
  let row: r<FirstRunRecord> | null = kept ?? null;
  const persistence: FirstRunPersistence = {
    load: () => Promise.resolve(row),
    save: (_origin: string, record: r<FirstRunRecord>) => {
      row = record;
      return Promise.resolve();
    },
  };
  return { persistence, read: () => row };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

async function started(kept?: r<FirstRunRecord>) {
  const db = memory(kept);
  const store = new FirstRunRecordStore();
  await store.attach(db.persistence, ORIGIN, () => undefined);
  store.bind("owner-a");
  return { db, store };
}

test("a first run that ended at First Space keeps that step, one that ran to its end keeps done, and only the first is the notice's", () => {
  const space = finishedRecord(null, "owner-a", "first-space");
  expect(space).toMatchObject({
    owner: "owner-a",
    currentStep: "first-space",
    finished: true,
  });
  // Every step is done in both.
  expect(space.doneSteps).toEqual(finishedRecord(null, "owner-a").doneSteps);
  expect(finishedRecord(null, "owner-a").currentStep).toBe("done");
  expect(endedWithSpace(space, "owner-a")).toBe(true);
  expect(endedWithSpace(finishedRecord(null, "owner-a"), "owner-a")).toBe(
    false,
  );
  // Another account's record is no one else's notice, and an unfinished first run has not ended anywhere.
  expect(endedWithSpace(space, "owner-b")).toBe(false);
  expect(endedWithSpace(null, "owner-a")).toBe(false);
  expect(
    endedWithSpace(visited(null, "owner-a", "first-space", ""), "owner-a"),
  ).toBe(false);
  // Marking the notice seen ends the record as done, so it is shown once.
  const seen = finishedRecord(space, "owner-a");
  expect(seen.currentStep).toBe("done");
  expect(endedWithSpace(seen, "owner-a")).toBe(false);
  expect(finishedRecord(seen, "owner-a")).toBe(seen);
});

test("the record on the phone says the first run went to create a Space after a kill, until the notice is seen", async () => {
  const first = await started(visited(null, "owner-a", "first-space", ""));
  first.store.finish("first-space");
  await settle();
  expect(endedWithSpace(first.db.read(), "owner-a")).toBe(true);
  // The app is killed and starts again: the same record is read back.
  const again = await started(first.db.read()!);
  expect(endedWithSpace(again.store.snapshot().record, "owner-a")).toBe(true);
  // The entry gate still opens Chats: the first run is over.
  expect(entryProgress(false, again.store.snapshot(), "owner-a")).toEqual({
    kind: "finished",
  });
  // Got it marks the notice seen, and that too outlives a kill.
  again.store.finish();
  await settle();
  expect(endedWithSpace(again.db.read(), "owner-a")).toBe(false);
  expect(again.db.read()).toMatchObject({
    currentStep: "done",
    finished: true,
  });
  const later = await started(again.db.read()!);
  expect(endedWithSpace(later.store.snapshot().record, "owner-a")).toBe(false);
});

test("a first run that ends before the record or the account is known waits and still keeps where it ended", async () => {
  const db = memory(visited(null, "owner-a", "first-space", ""));
  const store = new FirstRunRecordStore();
  store.finish("first-space");
  await store.attach(db.persistence, ORIGIN, () => undefined);
  expect(endedWithSpace(db.read(), "owner-a")).toBe(false);
  store.bind("owner-a");
  await settle();
  expect(endedWithSpace(db.read(), "owner-a")).toBe(true);
});

test("the first run tells whoever listens where it ended, and a plain end says none", () => {
  const ended: (RecordedStep | undefined)[] = [];
  const stop = firstRun.onFinish((endedAt) => ended.push(endedAt));
  firstRun.begin();
  firstRun.finish("first-space");
  firstRun.begin();
  firstRun.finish();
  stop();
  expect(ended).toEqual(["first-space", undefined]);
});

test("Create Space ends the first run at First Space and opens the new Space flow; Skip goes on to the last page and ends nothing", () => {
  useThemeKind("ios");
  env.native.routes.length = 0;
  const ended: (RecordedStep | undefined)[] = [];
  const stop = firstRun.onFinish((endedAt) => ended.push(endedAt));
  const tree = draw(FirstSpaceScreen, {});
  call(barButton(tree, "Skip"));
  expect(ended).toEqual([]);
  expect(env.native.routes).toEqual(["push /onboarding/done"]);
  call(pressable(tree, "Create Space"));
  stop();
  expect(ended).toEqual(["first-space"]);
  expect(env.native.routes.at(-1)).toBe("push /groups/new");
});

test("a first run that ended at First Space opens Chats like any ended one", () => {
  const record = finishedRecord(null, "owner-a", "first-space");
  const input = {
    inFirstRun: false,
    session: "present",
    account: "signed_in",
    linked: "none",
    progress: entryProgress(false, { loaded: true, record }, "owner-a"),
    linkedChecked: false,
  } as const;
  expect(decideEntry(input)).toEqual({ kind: "stay" });
});
