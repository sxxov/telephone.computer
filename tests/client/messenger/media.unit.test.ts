import { afterEach, beforeEach, expect, test } from "bun:test";
import type {
  MediaChange,
  ReadMediaResponse,
} from "@common/contracts/native/media";
// Loaded first, for the native modules it puts in place before the app's code loads.
import { loadModule, media, resetMedia } from "./media-native.support";
import type * as App from "../../../packages/client/messenger/src/native/app";
import type * as Device from "../../../packages/client/messenger/src/features/media/device-file";
import type * as Present from "../../../packages/client/messenger/src/features/media/open-attachment";
import {
  copyName,
  typeIdentifierOf,
  unopenableText,
} from "../../../packages/client/messenger/src/features/media/attachment";
import {
  mediaLabel,
  mediaState,
  photoFailure,
} from "../../../packages/client/messenger/src/features/media/labels";
import { initials } from "../../../packages/client/messenger/src/lib/names";
import {
  MEDIA_VIEWER,
  mediaViewerRoute,
} from "../../../packages/client/messenger/src/features/media/routes";
import { applyMediaChange } from "../../../packages/client/messenger/src/native/changes";
import { mediaQuery } from "../../../packages/client/messenger/src/native/queries";
import { createReadModel } from "../../../packages/client/messenger/src/native/read-model";
import { env } from "./ui.support";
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
// The modules that hand a file to the system load the native modules, so they load after the stand-ins.
const { clearCopies, openFile, shareFile } = await loadModule<typeof Device>(
  "features/media/device-file.ts",
);
const { presentAttachment, shareAttachment } = await loadModule<typeof Present>(
  "features/media/open-attachment.ts",
);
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
  // A ready file carries its media type, which names its extension to the system.
  expect(mediaState(ready)).toEqual({
    kind: "ready",
    uri: file,
    mime: "image/png",
  });
  expect(mediaState({ ...ready, mime: null })).toEqual({
    kind: "ready",
    uri: file,
    mime: null,
  });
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
  const failed = (code: string) =>
    photoFailure({
      state: { kind: "unavailable", code } as never,
      uri: null,
      attempt: 0,
    });
  expect(failed("too_large")).toBe("Photo too large to show here");
  expect(failed("gone")).toBe("Photo not available");
  expect(initials("Aisha Rahman")).toBe("AR");
  expect(initials("Mum")).toBe("M");
  expect(initials("Project Falcon team")).toBe("PT");
  expect(initials("+1 555-010-0006 ~Ben")).toBe("B");
  expect(initials("明天")).toBe("明");
  expect(initials("+60 12")).toBe("+");
});

// An attachment handed to the system (NU-08): Quick Look on iOS, the system
// chooser on Android, and the share sheet. The phone's cache keeps a file
// under a name with no extension and outside what Android's file provider
// serves, so the system is handed a copy under a proper name.

const cached =
  "file:///data/user/0/computer.telephone.messenger/no_backup/connector/attachments/whatsapp/media-aa";
const copies = "file:///cache/attachment-copies";

beforeEach(() => {
  resetMedia();
  env.native.reported.length = 0;
});

test("a copy is named for what it is: the source's name, or the kind of attachment, with the extension the system needs", () => {
  expect(
    copyName({ name: "Report.pdf", kind: "file", mime: "application/pdf" }),
  ).toBe("Report.pdf");
  expect(
    copyName({ name: "Report", kind: "file", mime: "application/pdf" }),
  ).toBe("Report.pdf");
  expect(copyName({ name: null, kind: "image", mime: "image/jpeg" })).toBe(
    "Photo.jpg",
  );
  expect(copyName({ name: "", kind: "voice", mime: "audio/ogg" })).toBe(
    "Voice message.ogg",
  );
  // A name that has an extension keeps it, whatever the type says; one with none and no known type has none.
  expect(copyName({ name: "notes.TXT", kind: "file", mime: "image/png" })).toBe(
    "notes.TXT",
  );
  expect(copyName({ name: "data", kind: "file", mime: null })).toBe("data");
  expect(
    copyName({ name: "data", kind: "file", mime: "application/x-odd" }),
  ).toBe("data");
  expect(
    copyName({
      name: "Budget",
      kind: "file",
      mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    }),
  ).toBe("Budget.xlsx");
});

test("a copy's name has nothing in it that is not a file name, and keeps its end when it is too long", () => {
  expect(copyName({ name: "a/b:c?.pdf", kind: "file", mime: null })).toBe(
    "a_b_c_.pdf",
  );
  expect(copyName({ name: "../../etc/passwd", kind: "file", mime: null })).toBe(
    "_.._etc_passwd",
  );
  expect(copyName({ name: ".hidden", kind: "file", mime: null })).toBe(
    "hidden",
  );
  expect(
    copyName({
      name: "tab\there\u0000.png",
      kind: "file",
      mime: null,
    }).includes("\u0000"),
  ).toBe(false);
  const long = copyName({
    name: `${"x".repeat(400)}.pdf`,
    kind: "file",
    mime: "application/pdf",
  });
  expect(long).toHaveLength(255);
  expect(long.endsWith(".pdf")).toBe(true);
});

test("an extension comes from the name, else from the media type, and iOS's type identifier from the extension", () => {
  const named = (name: string | null, mime: string | null) =>
    copyName({ name, kind: "file", mime });
  expect(named("Photo.JPEG", null)).toBe("Photo.JPEG");
  expect(named(null, "video/mp4")).toBe("File.mp4");
  expect(named("no-extension", "image/heic")).toBe("no-extension.heic");
  expect(named("archive.tar.gz", "application/zip")).toBe("archive.tar.gz");
  expect(named(null, null)).toBe("File");
  expect(typeIdentifierOf("Photo.jpg")).toBe("public.jpeg");
  expect(typeIdentifierOf("Report.PDF")).toBe("com.adobe.pdf");
  expect(typeIdentifierOf("clip.mp4")).toBe("public.data");
  expect(typeIdentifierOf("noext")).toBe("public.data");
  expect(unopenableText("too_large")).toBe(
    "This file is too large to open here.",
  );
  expect(unopenableText("gone")).toBe("This file isn't available right now.");
});

const pdf = { uri: cached, name: "Report.pdf", mime: "application/pdf" };

test("opening a file copies it into the app's cache under its name and asks the platform to show the copy", async () => {
  expect(await openFile(pdf)).toBe("shown");
  expect(media.log).toEqual([
    "platform clearAttachmentCopies",
    `create ${copies}`,
    `copy ${cached} -> ${copies}/Report.pdf`,
    "platform openFile",
  ]);
  // The call names the copy, never the attachment cache, and how to title it.
  expect(media.platform.at(-1)).toEqual({
    method: "openFile",
    request: {
      uri: `${copies}/Report.pdf`,
      name: "Report.pdf",
      mime: "application/pdf",
    },
  });
  // A file whose media type is not known goes without one.
  await openFile({ ...pdf, mime: null });
  expect(media.platform.at(-1)?.request).toEqual({
    uri: `${copies}/Report.pdf`,
    name: "Report.pdf",
    mime: null,
  });
});

test("only one copy exists: the last is removed before the next is made, and the attachment cache is only read", async () => {
  await openFile(pdf);
  media.log.length = 0;
  await openFile({ ...pdf, name: "Other.pdf" });
  expect(media.log.slice(0, 3)).toEqual([
    "platform clearAttachmentCopies",
    `create ${copies}`,
    `copy ${cached} -> ${copies}/Other.pdf`,
  ]);
  // The only changes to the attachment cache are reads: a copy from it, never a move or a removal.
  expect(
    media.log.filter(
      (change) => change.includes(cached) && !change.startsWith("copy"),
    ),
  ).toEqual([]);
});

test("a file nothing on the phone opens is reported as unsupported, and a failure of the platform is the caller's", async () => {
  media.answer = (method) =>
    method === "openFile" ? { outcome: "unsupported" } : { cleared: true };
  expect(await openFile(pdf)).toBe("unsupported");
  media.answer = (method) => {
    if (method === "openFile") throw new Error("not a copy in the app's cache");
    return { cleared: true };
  };
  await expect(openFile(pdf)).rejects.toThrow("not a copy in the app's cache");
  // An answer that is not an outcome is refused, not mapped.
  media.answer = (method) =>
    method === "openFile" ? { outcome: "maybe" } : { cleared: true };
  await expect(openFile(pdf)).rejects.toThrow(
    "Invalid native openFile response",
  );
});

test("the platform is never handed a request that is not a file copy: a path, a missing name, or an extra field", async () => {
  const { appPlatform } = await loadModule<typeof App>("native/app.ts");
  const request = { uri: `${copies}/a.pdf`, name: "a.pdf", mime: null };
  await expect(appPlatform.openFile(request)).resolves.toEqual({
    outcome: "shown",
  });
  for (const bad of [
    { ...request, uri: "/data/user/0/a.pdf" },
    { ...request, name: "" },
    { ...request, mime: "PDF" },
    { ...request, extra: true },
  ])
    await expect(appPlatform.openFile(bad as never)).rejects.toThrow(
      "Invalid native openFile request",
    );
});

test("sharing hands the copy to the share sheet with its type, and removes the copy when the sheet closes, even when sharing failed", async () => {
  await shareFile({ uri: cached, name: "Photo.jpg", mime: "image/jpeg" });
  expect(media.shared).toEqual([
    {
      uri: `${copies}/Photo.jpg`,
      options: { mimeType: "image/jpeg", UTI: "public.jpeg" },
    },
  ]);
  expect(media.log.at(-1)).toBe("platform clearAttachmentCopies");
  media.log.length = 0;
  media.share = () => Promise.reject(new Error("sheet failed"));
  await expect(
    shareFile({ uri: cached, name: "Photo.jpg", mime: null }),
  ).rejects.toThrow("sheet failed");
  expect(media.shared.at(-1)?.options).toEqual({ UTI: "public.jpeg" });
  expect(media.log.at(-1)).toBe("platform clearAttachmentCopies");
});

test("the copies can be cleared on their own, which is what clearing the media cache does", async () => {
  await clearCopies();
  expect(media.platform).toEqual([
    { method: "clearAttachmentCopies", request: {} },
  ]);
});

/** The copies the platform was asked to show, in order. */
const opened = () =>
  media.platform
    .filter((call) => call.method === "openFile")
    .map((call) => (call.request as { uri: string }).uri);

const readyFile = (mime: string | null) =>
  ({ kind: "ready", uri: cached, mime }) as const;

test("a file the person taps opens in the system's viewer under the name the source gave it", async () => {
  await presentAttachment(readyFile("application/pdf"), {
    mediaName: "Invoice 17.pdf",
    mediaKind: "file",
  });
  expect(opened()).toEqual([`${copies}/Invoice 17.pdf`]);
  // Without a name, the kind and the media type name it.
  await presentAttachment(readyFile("audio/ogg"), {
    mediaName: null,
    mediaKind: "voice",
  });
  expect(opened().at(-1)).toBe(`${copies}/Voice message.ogg`);
  expect(media.alerts).toEqual([]);
});

test("a file that cannot be opened tells the person why, and an unexpected failure is reported without the file", async () => {
  await presentAttachment(
    { kind: "unavailable", code: "too_large" },
    { mediaName: "Big.zip", mediaKind: "file" },
  );
  expect(media.alerts).toEqual([
    "Can't open this file: This file is too large to open here.",
  ]);
  expect(opened()).toEqual([]);
  media.answer = (method) =>
    method === "openFile" ? { outcome: "unsupported" } : { cleared: true };
  await presentAttachment(readyFile("application/x-odd"), {
    mediaName: "odd.bin",
    mediaKind: "file",
  });
  expect(media.alerts.at(-1)).toBe(
    "Can't open this file: No app on this phone can open it.",
  );
  media.answer = (method) => {
    if (method === "openFile") throw new Error("boom");
    return { cleared: true };
  };
  await presentAttachment(readyFile(null), {
    mediaName: "x",
    mediaKind: "file",
  });
  expect(media.alerts.at(-1)).toBe(
    "Couldn't open the file: Something went wrong. Try again.",
  );
  expect(env.native.reported).toHaveLength(1);
});

test("a photo is shared as Photo with its extension, and a failed share is reported and told", async () => {
  await shareAttachment(readyFile("image/png"), {
    mediaName: null,
    mediaKind: "image",
  });
  expect(media.shared.map((share) => share.uri)).toEqual([
    `${copies}/Photo.png`,
  ]);
  media.share = () => Promise.reject(new Error("boom"));
  await shareAttachment(readyFile("image/png"), {
    mediaName: null,
    mediaKind: "image",
  });
  expect(media.alerts).toEqual([
    "Couldn't share the photo: Something went wrong. Try again.",
  ]);
  expect(env.native.reported).toHaveLength(1);
});

test("the viewer's route names the network and the photo's handle, never the photo, and presents over the conversation", () => {
  expect(mediaViewerRoute("whatsapp", handle)).toEqual({
    pathname: "/media/photo",
    params: { network: "whatsapp", handle },
  });
  expect(MEDIA_VIEWER).toMatchObject({
    presentation: "fullScreenModal",
    animation: "fade",
    title: "Photo",
  });
});
