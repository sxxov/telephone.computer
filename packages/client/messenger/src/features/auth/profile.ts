import { AUTH_NAME_MAX_LENGTH } from "@common/contracts/limits";

/**
 * What the person typed on "About You" (FTUE03): a name and a photo. The name
 * is saved to the account when they continue (`PATCH /v2/me`, M13); this holds
 * it until then, prefilled from the provider. The API keeps no photo yet, so
 * the photo is held for this run of the app only, never written to disk or
 * sent anywhere.
 */
export type ProfileDraft = {
  name: string;
  /** Where the name was filled in from ("Apple", "Google"); null when the person typed it. */
  source: string | null;
  /** A photo the picker copied into the app's cache; null for none. */
  photoUri: string | null;
};

const empty: ProfileDraft = { name: "", source: null, photoUri: null };

class ProfileDraftStore {
  #draft: ProfileDraft = empty;
  readonly #listeners = new Set<() => void>();

  readonly getDraft = (): ProfileDraft => this.#draft;

  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  };

  #set(next: r<Partial<ProfileDraft>>): void {
    this.#draft = { ...this.#draft, ...next };
    for (const listener of this.#listeners) listener();
  }

  /** The provider's name, for a field the person has not typed in yet. */
  prefill(name: string | null, source: string): void {
    const trimmed = name?.trim() ?? "";
    if (this.#draft.name === "" && trimmed !== "")
      this.#set({ name: trimmed.slice(0, AUTH_NAME_MAX_LENGTH), source });
  }

  /** The name kept from before the app was killed, for a field still empty; the person typed it, so it names no source. */
  restore(name: string): void {
    const kept = name.trim() === "" ? "" : name.slice(0, AUTH_NAME_MAX_LENGTH);
    if (this.#draft.name === "" && kept !== "")
      this.#set({ name: kept, source: null });
  }

  /** What the person typed; it is theirs now, so it no longer says where it came from. */
  setName(name: string): void {
    this.#set({ name: name.slice(0, AUTH_NAME_MAX_LENGTH), source: null });
  }

  setPhoto(photoUri: string | null): void {
    this.#set({ photoUri });
  }

  /** Forgets everything, when the first run ends. */
  clear(): void {
    this.#draft = empty;
    for (const listener of this.#listeners) listener();
  }
}

export const profileDraft = new ProfileDraftStore();
