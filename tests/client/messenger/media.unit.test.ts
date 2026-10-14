import { afterEach, expect, mock, test } from "bun:test";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type {
  MediaChange,
  ReadMediaResponse,
} from "@common/contracts/native/media";
import type { MediaImage } from "../../../packages/client/messenger/src/features/media/api";
import {
  initials,
  mediaLabel,
  mediaState,
  unavailableText,
} from "../../../packages/client/messenger/src/features/media/labels";
import { applyMediaChange } from "../../../packages/client/messenger/src/native/changes";
import { mediaQuery } from "../../../packages/client/messenger/src/native/queries";
import { createReadModel } from "../../../packages/client/messenger/src/native/read-model";
import { queryHarness } from "./query.support";
import { FakeDevice, connection } from "./read-model.support";

// Avatars and attachments read on demand (M3d): the read, the hint that it
// ended, and what the views show at each step.

const whatsapp = connection("whatsapp");
const handle = `mxc://telephone.computer.local/${"a".repeat(48)}`;
const other = `mxc://telephone.computer.local/${"b".repeat(48)}`;
const file = "file:///data/connectors/attachments/whatsapp/media-aa";
const ready: ReadMediaResponse = {
  state: "ready",
  uri: file,
  mime: "image/png",
  code: null,
};
const loading: ReadMediaResponse = {
  state: "loading",
  uri: null,
  mime: null,
  code: null,
};
const harness = queryHarness();
afterEach(() => harness.reset());

test("a media read answers loading, and the hint that names its handle reads it ready", async () => {
  const fake = new FakeDevice();
  fake.open.set("whatsapp", whatsapp);
  fake.media.set(handle, [loading, ready]);
  const readModel = createReadModel(fake.native);
  const hinted: Promise<void>[] = [];
  const hints = readModel.subscribeMedia((change: r<MediaChange>) => {
    hinted.push(applyMediaChange(harness.client(), change));
  });
  const options = mediaQuery(readModel, whatsapp, handle);
  const watcher = harness.watch(options);
  expect(await harness.client().fetchQuery(options)).toEqual(loading);
  // A hint for another handle reads nothing; an invalid one is dropped.
  fake.emitMedia({ ...whatsapp, handle: other });
  fake.emitMedia({ ...whatsapp, handle: "mxc://elsewhere/1" });
  await Promise.all(hinted);
  expect(fake.callsFor("readMedia")).toHaveLength(1);
  fake.emitMedia({ ...whatsapp, handle });
  await Promise.all(hinted);
  expect(watcher.getCurrentResult().data).toEqual(ready);
  expect(fake.callsFor("readMedia", { handle })).toHaveLength(2);
  hints.remove();
});

test("media states, labels and initials", () => {
  expect(mediaState(undefined)).toEqual({ kind: "waiting" });
  expect(mediaState(loading)).toEqual({ kind: "waiting" });
  expect(mediaState(ready)).toEqual({ kind: "ready", uri: file });
  expect(
    mediaState({ ...loading, state: "unavailable", code: "too_large" }),
  ).toEqual({ kind: "unavailable", code: "too_large" });
  expect(mediaState({ ...loading, state: "unavailable" })).toEqual({
    kind: "unavailable",
    code: "failed",
  });
  expect(mediaLabel("voice")).toBe("Voice message");
  expect(mediaLabel("hologram")).toBe("Attachment");
  expect(mediaLabel(null)).toBe("Attachment");
  // A refusal to show a large photo says why (plan064 M3d bounds the size).
  expect(unavailableText("too_large")).toBe("Photo too large to show here");
  expect(unavailableText("gone")).toBe("Photo not available");
  expect(initials("Aisha Rahman")).toBe("AR");
  expect(initials("Mum")).toBe("M");
  expect(initials("Project Falcon team")).toBe("PT");
  expect(initials("+1 555-010-0006 ~Ben")).toBe("B");
  expect(initials("明天")).toBe("明");
  expect(initials("+60 12")).toBe("+");
});

// React Native does not load outside the app; the render-only views are
// called down to host elements (as in chat-components.unit.test.ts).
const source = (path: string) =>
  fileURLToPath(
    new URL(`../../../packages/client/messenger/src/${path}`, import.meta.url),
  );
const avatarFile = source("features/media/components/Avatar.tsx");
await mock.module(
  realpathSync(Bun.resolveSync("react-native", avatarFile)),
  () => ({
    View: "View",
    Text: "Text",
    Image: "Image",
    StyleSheet: {
      create: (styles: unknown) => styles,
      absoluteFill: { position: "absolute" },
    },
  }),
);
type Component = (props: r<Record<string, unknown>>) => unknown;
const { Avatar } = (await import(avatarFile)) as { Avatar: Component };
const { MessageMedia } = (await import(
  source("features/media/components/MessageMedia.tsx")
)) as { MessageMedia: Component };

type Node = { type: unknown; props: Record<string, unknown> };
const isNode = (value: unknown): value is Node =>
  typeof value === "object" && value !== null && "props" in value;
function nodes(value: unknown, type: string): Node[] {
  if (Array.isArray(value))
    return value.flatMap((item: unknown) => nodes(item, type));
  if (!isNode(value)) return [];
  return [
    ...(value.type === type ? [value] : []),
    ...nodes(value.props.children, type),
  ];
}
function text(value: unknown): string {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return value.map(text).join("");
  return isNode(value) ? text(value.props.children) : "";
}

function image(fields: r<Partial<MediaImage>>): MediaImage {
  return {
    state: { kind: "waiting" },
    uri: null,
    drawn: false,
    attempt: 0,
    onLoad: () => undefined,
    onError: () => undefined,
    ...fields,
  };
}

test("an avatar shows initials until its photo draws, and only a drawn photo is labelled", () => {
  const waiting = Avatar({ name: "Aisha Rahman", image: image({}), size: 44 });
  expect(text(waiting)).toBe("AR");
  expect(nodes(waiting, "Image")).toEqual([]);
  const loaded = image({
    state: { kind: "ready", uri: file },
    uri: file,
  });
  const drawing = nodes(
    Avatar({ name: "Aisha Rahman", image: loaded, size: 44 }),
    "Image",
  )[0];
  expect(drawing?.props.source).toEqual({ uri: file });
  expect(drawing?.props.accessibilityLabel).toBeUndefined();
  const drawn = nodes(
    Avatar({
      name: "Aisha Rahman",
      image: { ...loaded, drawn: true },
      size: 44,
    }),
    "Image",
  )[0];
  expect(drawn?.props.accessibilityLabel).toBe("Photo of Aisha Rahman");
  expect(drawn?.props.accessible).toBe(true);
});

test("a message's attachment: a photo once drawn, the name of anything else, and why a photo is missing", () => {
  const view = (fields: r<Record<string, unknown>>) =>
    MessageMedia({
      kind: "image",
      image: image({}),
      aspect: null,
      onSize: () => undefined,
      ...fields,
    });
  expect(text(view({ kind: "voice", image: null }))).toBe("Voice message");
  expect(text(view({ kind: "file", image: null }))).toBe("File");
  const waiting = view({}) as Node;
  expect(waiting.props.accessibilityLabel).toBe("Loading photo");
  expect(nodes(waiting, "Image")).toEqual([]);
  const sizes: number[][] = [];
  const drawn = image({
    state: { kind: "ready", uri: file },
    uri: file,
    drawn: true,
  });
  const photo = nodes(
    view({
      image: drawn,
      aspect: 1.5,
      onSize: (width: number, height: number) => sizes.push([width, height]),
    }),
    "Image",
  )[0];
  expect(photo?.props.accessibilityLabel).toBe("Photo");
  (photo?.props.onLoad as (event: unknown) => void)({
    nativeEvent: { source: { width: 480, height: 320 } },
  });
  expect(sizes).toEqual([[480, 320]]);
  expect(
    text(
      view({
        image: image({ state: { kind: "unavailable", code: "too_large" } }),
      }),
    ),
  ).toBe("Photo too large to show here");
  // A file that would not draw twice shows as not available.
  expect(
    text(
      view({
        image: image({ state: { kind: "ready", uri: file }, attempt: 2 }),
      }),
    ),
  ).toBe("Photo not available");
});
