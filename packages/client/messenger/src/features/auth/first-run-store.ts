import {
  finishedRecord,
  visited,
  type FirstRunRecord,
  type RecordedStep,
} from "./first-run-record";

/** Where the first run's record is kept between runs of the app. */
export interface FirstRunPersistence {
  load(origin: string): Promise<r<FirstRunRecord> | null>;
  save(origin: string, record: r<FirstRunRecord>): Promise<void>;
}

/** What the store holds: nothing is known until the record was read. */
export type FirstRunSnapshot = {
  readonly loaded: boolean;
  readonly record: r<FirstRunRecord> | null;
};

const UNLOADED: FirstRunSnapshot = { loaded: false, record: null };

/**
 * The first run's record on this phone (C131): the step the person is on, the
 * steps behind it and the About You name until it is saved. It is read from
 * the local database once the app opened it (`attach`) and written on each
 * change, so a killed app opens the first run where it was. The database is
 * the authority; this holds what was read and what the person did since.
 * A write that fails is reported and the first run goes on from memory.
 *
 * Writing needs the record read and the signed-in account (`bind`): the record
 * is the account's, and another account's record is replaced when its first
 * run starts. A `finish` before both are known waits for them; a `visit`
 * before them is ignored, and made again once they are.
 */
export class FirstRunRecordStore {
  readonly #listeners = new Set<() => void>();
  #persistence: FirstRunPersistence | null = null;
  #origin = "";
  #report: (error: unknown) => void = () => undefined;
  #snapshot: FirstRunSnapshot = UNLOADED;
  #owner: string | null = null;
  #name = "";
  #finishWhenKnown = false;
  #finishedAt: RecordedStep | undefined;
  #writes: Promise<void> = Promise.resolve();

  /** Reads the record kept for `origin`; the snapshot is loaded once it arrives. A read that fails leaves it unloaded. */
  async attach(
    persistence: FirstRunPersistence,
    origin: string,
    report: (error: unknown) => void,
  ): Promise<void> {
    this.#persistence = persistence;
    this.#origin = origin;
    this.#report = report;
    this.#set({ loaded: true, record: await persistence.load(origin) });
    this.#settle();
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  };

  readonly snapshot = (): FirstRunSnapshot => this.#snapshot;

  /** The signed-in account is known (or null: signed out). */
  bind(owner: string | null): void {
    this.#owner = owner;
    this.#settle();
  }

  /** Applies a `finish` that came before the record and the account were known. */
  #settle(): void {
    if (this.#finishWhenKnown) this.finish(this.#finishedAt);
  }

  /** The name typed so far on About You, saved with the record while that is the step or ahead of it. */
  savedName(owner: string): string {
    const record = this.#snapshot.record;
    return record?.owner === owner ? record.nameDraft : "";
  }

  /** The person reached `step` of the first run. */
  visit(step: RecordedStep): void {
    const owner = this.#owner;
    if (owner === null || !this.#snapshot.loaded) return;
    this.#change(visited(this.#snapshot.record, owner, step, this.#name));
  }

  /** The first run ended, from `endedAt` (the last page by default; "first-space" when it went to create a Space). */
  finish(endedAt?: RecordedStep): void {
    const owner = this.#owner;
    if (owner === null || !this.#snapshot.loaded) {
      this.#finishWhenKnown = true;
      this.#finishedAt = endedAt;
      return;
    }
    this.#finishWhenKnown = false;
    this.#name = "";
    this.#change(finishedRecord(this.#snapshot.record, owner, endedAt));
  }

  /** What the person typed on About You. */
  setName(name: string): void {
    this.#name = name;
    const record = this.#snapshot.record;
    if (record === null || record.finished || record.owner !== this.#owner)
      return;
    // The name belongs to the record only up to About You: after it, it was saved.
    if (
      record.currentStep === "how-it-works" ||
      record.currentStep === "about-you"
    )
      this.#change(visited(record, record.owner, record.currentStep, name));
  }

  #change(next: r<FirstRunRecord>): void {
    if (next === this.#snapshot.record) return;
    this.#set({ loaded: this.#snapshot.loaded, record: next });
    const persistence = this.#persistence;
    if (persistence === null) return;
    this.#writes = this.#writes
      .then(() => persistence.save(this.#origin, next))
      .catch((error: unknown) => this.#report(error));
  }

  #set(next: FirstRunSnapshot): void {
    this.#snapshot = next;
    for (const listener of this.#listeners) listener();
  }
}
