import { afterEach, expect, test } from "bun:test";
import type {
  MediaChange,
  ReadMediaResponse,
} from "@common/contracts/native/media";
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
