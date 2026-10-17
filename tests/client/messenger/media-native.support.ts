import { mock } from "bun:test";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
// Loaded for what it puts in place: the shared React Native stand-in this file
// adds the system alert to.
import "./ui.support";

// The native modules behind the message links, the photo viewer and the file
// opener (NU-08). None loads outside the app; each stand-in records what the
// app asked of it in `media`, in order, so a test reads what the system was
// handed. A module's stand-in cannot gain an export once something has imported
// it, so this file is loaded before the app's code is (`conversation.support`
// loads it).

const anchor = fileURLToPath(
  new URL(
    "../../../packages/client/messenger/src/ui/components/Icon.tsx",
    import.meta.url,
  ),
);
const resolved = (specifier: string) =>
  realpathSync(Bun.resolveSync(specifier, anchor));

/** A file or folder the stand-in for the file system was asked about. */
type Part = string | { uri: string };

export const media = {
  /** The system alerts shown, in order: "title: message". */
  alerts: [] as string[],
  /** The haptics performed, in order. */
  haptics: [] as string[],
  /** What the system's document viewer (Quick Look, the Android chooser) was handed. */
  viewed: [] as { uri: string; mimeType?: string; headerTitle?: string }[],
  /** What a view answers: nothing (it shows), or an error it throws; a test replaces it. */
  view: (): Promise<null> => Promise.resolve(null),
  /** What the share sheet was handed. */
  shared: [] as {
    uri: string;
    options: { mimeType?: string; UTI?: string };
  }[],
  /** What a share answers; a test replaces it to hold or fail it. */
  share: (): Promise<void> => Promise.resolve(),
  /** The file system's changes, in order: "create <folder>", "copy <from> -> <to>", "delete <folder>". */
  files: [] as string[],
  /** The folders that exist. */
  folders: new Set<string>(),
  /** The viewer's own error for a file nothing opens, as the library gives it. */
  unsupported: () =>
    Object.assign(new Error("cannot preview"), {
      code: "UNABLE_TO_OPEN_FILE_TYPE",
    }),
};

/** Forgets what a test did. */
export function resetMedia(): void {
  media.alerts.length = 0;
  media.haptics.length = 0;
  media.viewed.length = 0;
  media.shared.length = 0;
  media.files.length = 0;
  media.folders.clear();
  media.view = () => Promise.resolve(null);
  media.share = () => Promise.resolve();
}

await mock.module(resolved("expo-image"), () => ({ Image: "Image" }));
await mock.module(resolved("expo-haptics"), () => ({
  AndroidHaptics: { Long_Press: "long-press" },
  performAndroidHapticsAsync: (type: string) => {
    media.haptics.push(type);
    return Promise.resolve();
  },
}));
await mock.module(resolved("@react-native-documents/viewer"), () => ({
  viewDocument: (options: r<(typeof media.viewed)[number]>) => {
    media.viewed.push({ ...options });
    return media.view();
  },
  errorCodes: {
    UNABLE_TO_OPEN_FILE_TYPE: "UNABLE_TO_OPEN_FILE_TYPE",
    NULL_PRESENTER: "NULL_PRESENTER",
  },
  isErrorWithCode: (error: unknown) =>
    error instanceof Error && "code" in error,
}));
await mock.module(resolved("expo-sharing"), () => ({
  shareAsync: (
    uri: string,
    options: r<(typeof media.shared)[number]["options"]>,
  ) => {
    media.shared.push({ uri, options: { ...options } });
    return media.share();
  },
}));

const join = (parts: readonly Part[]): string =>
  parts
    .map((part: r<Part>) => (typeof part === "string" ? part : part.uri))
    .join("/");

class Directory {
  readonly uri: string;
  constructor(...parts: readonly Part[]) {
    this.uri = join(parts);
  }
  get exists(): boolean {
    return media.folders.has(this.uri);
  }
  create(): void {
    media.folders.add(this.uri);
    media.files.push(`create ${this.uri}`);
  }
  delete(): void {
    media.folders.delete(this.uri);
    media.files.push(`delete ${this.uri}`);
  }
}

class File {
  readonly uri: string;
  constructor(...parts: readonly Part[]) {
    this.uri = join(parts);
  }
  copy(to: r<{ uri: string }>): Promise<void> {
    media.files.push(`copy ${this.uri} -> ${to.uri}`);
    return Promise.resolve();
  }
}

await mock.module(resolved("expo-file-system"), () => ({
  Directory,
  File,
  Paths: { cache: new Directory("file:///cache") },
}));

// The system alert: each call is recorded in `media.alerts`.
const reactNative = (await import(resolved("react-native"))) as {
  Alert: Record<string, unknown>;
};
reactNative.Alert.alert = (title: string, message?: string) => {
  media.alerts.push(message === undefined ? title : `${title}: ${message}`);
};

const messenger = (path: string) =>
  fileURLToPath(
    new URL(`../../../packages/client/messenger/${path}`, import.meta.url),
  );

/**
 * A module of the app's `src`, loaded by path once the stand-ins above are in
 * place (a static import of a module that loads React Native or a native
 * module would load it first, because modules with top-level awaits do not
 * hold back their siblings).
 */
export async function loadModule<Module>(path: string): Promise<Module> {
  return (await import(messenger(`src/${path}`))) as Module;
}
