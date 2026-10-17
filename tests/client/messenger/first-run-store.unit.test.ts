import { expect, test } from "bun:test";
import {
  entryProgress,
  decideEntry,
  type EntryInput,
} from "../../../packages/client/messenger/src/features/auth/first-run";
import type { FirstRunRecord } from "../../../packages/client/messenger/src/features/auth/first-run-record";
import {
  FirstRunRecordStore,
  type FirstRunPersistence,
} from "../../../packages/client/messenger/src/features/auth/first-run-store";

// The first run's record on the phone: written as the person goes, read again
// after a kill, and the entry gate decides from it.

/** The database as the store sees it: one record per origin, with the writes it took. */
function memoryPersistence(kept?: r<FirstRunRecord>) {
  const rows = new Map<string, r<FirstRunRecord>>();
  if (kept !== undefined) rows.set("https://api.test", kept);
  const writes: r<FirstRunRecord>[] = [];
  let failing = false;
  const persistence: FirstRunPersistence = {
    load: async (origin: string) => rows.get(origin) ?? null,
    save: async (origin: string, record: r<FirstRunRecord>) => {
      if (failing) throw new Error("disk full");
      rows.set(origin, record);
      writes.push(record);
    },
  };
  return {
    persistence,
    rows,
    writes,
    fail: (value: boolean) => (failing = value),
  };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const ORIGIN = "https://api.test";

async function started(kept?: r<FirstRunRecord>) {
  const db = memoryPersistence(kept);
  const store = new FirstRunRecordStore();
  const errors: unknown[] = [];
  await store.attach(db.persistence, ORIGIN, (error: unknown) =>
    errors.push(error),
  );
  return { db, store, errors };
}

test("nothing is known until the record was read, and a record is read back after a kill", async () => {
  const db = memoryPersistence();
  const store = new FirstRunRecordStore();
  expect(store.snapshot()).toEqual({ loaded: false, record: null });
  store.bind("owner-a");
  store.visit("about-you");
  expect(store.snapshot().record).toBeNull();
  await store.attach(db.persistence, ORIGIN, () => undefined);
  expect(store.snapshot()).toEqual({ loaded: true, record: null });

  store.visit("how-it-works");
  store.visit("about-you");
  store.visit("link-apps");
  await flush();
  // The app is killed: a new process reads what the first one wrote.
  const second = new FirstRunRecordStore();
  await second.attach(db.persistence, ORIGIN, () => undefined);
  expect(second.snapshot().record).toMatchObject({
    owner: "owner-a",
    currentStep: "link-apps",
    doneSteps: ["how-it-works", "about-you"],
    finished: false,
  });
});

test("a visit that changes nothing writes nothing, and writes land in order", async () => {
  const { db, store } = await started();
  store.bind("owner-a");
  store.visit("how-it-works");
  store.visit("how-it-works");
  store.visit("about-you");
  await flush();
  expect(db.writes.map((record) => record.currentStep)).toEqual([
    "how-it-works",
    "about-you",
  ]);
});

test("a visit waits for the signed-in account, and is made again when the caller tries again", async () => {
  const { db, store } = await started();
  store.visit("about-you");
  await flush();
  expect(db.writes).toEqual([]);
  store.bind("owner-a");
  store.visit("about-you");
  await flush();
  expect(db.writes).toHaveLength(1);
});

test("the About You name is kept with the record until the person is past it", async () => {
  const { db, store } = await started();
  store.bind("owner-a");
  // A name from the provider arrives before the first screen is reached.
  store.setName("Aisha");
  store.visit("how-it-works");
  expect(store.snapshot().record?.nameDraft).toBe("Aisha");
  store.setName("Aisha R");
  store.visit("about-you");
  await flush();
  expect(db.rows.get(ORIGIN)?.nameDraft).toBe("Aisha R");
  expect(store.savedName("owner-a")).toBe("Aisha R");
  expect(store.savedName("owner-b")).toBe("");
  // Saved: the person went on, and the draft goes.
  store.visit("link-apps");
  await flush();
  expect(db.rows.get(ORIGIN)?.nameDraft).toBe("");
  // A name typed later does not come back to a record that is past About You.
  store.setName("Typed on a later screen");
  expect(store.snapshot().record?.nameDraft).toBe("");
});

test("finishing before the record or the account is known waits for them, and an ended first run stays ended", async () => {
  const db = memoryPersistence({
    owner: "owner-a",
    currentStep: "importing",
    doneSteps: ["how-it-works", "about-you", "link-apps"],
    nameDraft: "",
    finished: false,
  });
  const store = new FirstRunRecordStore();
  store.finish();
  await store.attach(db.persistence, ORIGIN, () => undefined);
  await flush();
  expect(db.writes).toEqual([]);
  store.bind("owner-a");
  await flush();
  expect(db.rows.get(ORIGIN)).toMatchObject({
    currentStep: "done",
    finished: true,
  });
  // The first run ended: a visit is only made while a first run is under way, so it needs a new start.
  store.finish();
  await flush();
  expect(db.writes).toHaveLength(1);
});

test("a write that fails is reported and the first run goes on from memory", async () => {
  const { db, store, errors } = await started();
  store.bind("owner-a");
  db.fail(true);
  store.visit("how-it-works");
  await flush();
  expect(errors).toHaveLength(1);
  expect(store.snapshot().record?.currentStep).toBe("how-it-works");
  db.fail(false);
  store.visit("about-you");
  await flush();
  expect(db.rows.get(ORIGIN)?.currentStep).toBe("about-you");
});

const entryBase: EntryInput = {
  inFirstRun: false,
  session: "present",
  account: "signed_in",
  linked: "loading",
  progress: { kind: "loading" },
  linkedChecked: false,
};

test("the entry gate reads the record: it resumes on the step, ignores another account's, and never waits on a database that cannot open", async () => {
  const { store } = await started({
    owner: "owner-a",
    currentStep: "notifications",
    doneSteps: ["how-it-works", "about-you", "link-apps", "importing"],
    nameDraft: "",
    finished: false,
  });
  const snapshot = store.snapshot();
  const unloaded = { loaded: false, record: null } as const;
  expect(entryProgress(false, unloaded, "owner-a")).toEqual({
    kind: "loading",
  });
  expect(entryProgress(true, unloaded, "owner-a")).toEqual({ kind: "none" });
  const mine = entryProgress(false, snapshot, "owner-a");
  expect(mine).toEqual({ kind: "in_progress", step: "notifications" });
  expect(decideEntry({ ...entryBase, progress: mine })).toEqual({
    kind: "go",
    path: "/onboarding/notifications",
  });
  // The account is not known yet (the app started offline): the record is trusted.
  expect(entryProgress(false, snapshot, null)).toEqual(mine);
  // Another account on this phone starts its own first run.
  expect(entryProgress(false, snapshot, "owner-b")).toEqual({ kind: "none" });
  expect(
    entryProgress(
      false,
      {
        loaded: true,
        record: { ...snapshot.record!, finished: true, currentStep: "done" },
      },
      "owner-a",
    ),
  ).toEqual({ kind: "finished" });
});
