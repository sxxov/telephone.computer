import { expect, test } from "bun:test";
import { NATIVE_SEND_ATTACHMENT_MAX_BYTES } from "@common/contracts/limits";
import {
  DraftStore,
  type DraftAttachment,
} from "../../../packages/client/messenger/src/data/drafts";
import { parseStoredDraft } from "../../../packages/client/messenger/src/data/draft-persistence";
import {
  attach,
  attachmentLabel,
  draftAttachmentLabel,
  type Pickers,
} from "../../../packages/client/messenger/src/features/composer/attachment";
import { Outbox } from "../../../packages/client/messenger/src/features/composer/outbox";
import {
  sendState,
  sendStateText,
} from "../../../packages/client/messenger/src/features/composer/send-state";
import { createNativeBridge } from "../../../packages/client/messenger/src/native/bridge";
import {
  chat,
  commandIds,
  connection,
  FakeSendRuntime,
  memoryRows,
  owner,
} from "./send.support";

const photo = {
  file: {
    kind: "image",
    uri: "file:///data/user/0/app/cache/ImagePicker/lunch.jpg",
    name: "lunch.jpg",
    mime: "image/jpeg",
  },
} satisfies DraftAttachment;
type PickedFile = NonNullable<Awaited<ReturnType<Pickers["photo"]>>>;
const place = {
  location: { latitudeE6: 3_139_000, longitudeE6: 101_686_900 },
} satisfies DraftAttachment;

function outboxFor(drafts: r<DraftStore>, runtime: r<FakeSendRuntime>) {
  const errors: unknown[] = [];
  const outbox = new Outbox(
    drafts,
    createNativeBridge(runtime.native),
    commandIds().next,
    (error: unknown) => errors.push(error),
  );
  return { outbox, errors };
}

function state(drafts: r<DraftStore>, outbox: Outbox) {
  return sendState(drafts.read(owner, chat), outbox.note(owner, chat));
}

test("an attachment alone can be sent, and a send takes its caption and attachment with it", async () => {
  const drafts = new DraftStore();
  expect(drafts.canSend(owner, chat)).toBe(false);
  drafts.setAttachment(owner, chat, photo);
  expect(drafts.canSend(owner, chat)).toBe(true);
  drafts.setText(owner, chat, "The lunch place");
  const command = await drafts.beginSend(owner, chat, "command-a");
  expect(command?.attachment).toEqual(photo);
  expect(command?.text).toBe("The lunch place");
  // Changing the attachment after the send began does not change the send.
  drafts.setAttachment(owner, chat, place);
  expect(drafts.read(owner, chat).send?.attachment).toEqual(photo);
  drafts.setAttachment(owner, chat, null);
  expect(drafts.read(owner, chat).attachment).toBeUndefined();
});

test("a confirmed attachment send clears the draft; a changed draft keeps its new attachment", async () => {
  const runtime = new FakeSendRuntime();
  const drafts = new DraftStore();
  const { outbox } = outboxFor(drafts, runtime);
  drafts.setAttachment(owner, chat, photo);
  drafts.setText(owner, chat, "Menu");
  await outbox.send(owner, chat, connection);
  expect(state(drafts, outbox)).toEqual({ kind: "sent" });
  expect(drafts.read(owner, chat).attachment).toBeUndefined();
  expect(drafts.read(owner, chat).text).toBe("");

  // The person picked another attachment while the send was with the runtime.
  const release = runtime.hold();
  drafts.setAttachment(owner, chat, photo);
  const sending = outbox.send(owner, chat, connection);
  await runtime.untilCalls(3);
  drafts.setAttachment(owner, chat, place);
  release();
  await sending;
  expect(drafts.read(owner, chat).attachment).toEqual(place);
});

test("a file goes out through sendAttachment with its caption, a place without one, and text through sendMessage", async () => {
  const runtime = new FakeSendRuntime();
  const drafts = new DraftStore();
  const { outbox } = outboxFor(drafts, runtime);
  drafts.setAttachment(owner, chat, photo);
  drafts.setText(owner, chat, "Menu");
  await outbox.send(owner, chat, connection);
  drafts.setAttachment(owner, chat, place);
  await outbox.send(owner, chat, connection);
  drafts.setText(owner, chat, "On my way");
  await outbox.send(owner, chat, connection);

  expect(runtime.attachmentCalls()).toEqual([
    expect.objectContaining({
      commandId: "command-1",
      caption: "Menu",
      file: photo.file,
    }),
    expect.objectContaining({
      commandId: "command-2",
      location: place.location,
    }),
  ]);
  expect("caption" in (runtime.attachmentCalls()[1] ?? {})).toBe(false);
  expect(runtime.sentIds()).toEqual(["command-3"]);
  expect(
    [...runtime.saved.values()].map((record) => [
      record.commandId,
      record.text,
      record.attachment?.kind,
    ]),
  ).toEqual([
    ["command-1", "Menu", "image"],
    ["command-2", "", "location"],
    ["command-3", "On my way", undefined],
  ]);
});

test("an attachment send that cannot reach the source waits and goes out under the same command id", async () => {
  const runtime = new FakeSendRuntime();
  runtime.online = false;
  const drafts = new DraftStore();
  const { outbox } = outboxFor(drafts, runtime);
  drafts.setAttachment(owner, chat, photo);
  await outbox.send(owner, chat, connection);
  expect(state(drafts, outbox)).toEqual({ kind: "queued", reason: "offline" });
  expect(await outbox.send(owner, chat, connection)).toBe(false);
  runtime.online = true;
  await outbox.deliver(owner, chat, connection);
  expect(state(drafts, outbox)).toEqual({ kind: "sent" });
  expect(runtime.attachmentCalls().map((call) => call.commandId)).toEqual([
    "command-1",
    "command-1",
  ]);
});

test("a waiting attachment send survives an app restart and is read, never sent twice", async () => {
  const runtime = new FakeSendRuntime();
  runtime.online = false;
  const { persistence } = memoryRows();
  const before = await DraftStore.open(persistence, () => undefined);
  const first = outboxFor(before, runtime);
  before.setAttachment(owner, chat, place);
  await first.outbox.send(owner, chat, connection);
  await before.drain();

  runtime.online = true;
  const after = await DraftStore.open(persistence, () => undefined);
  expect(after.read(owner, chat).send?.attachment).toEqual(place);
  const second = outboxFor(after, runtime);
  await second.outbox.flush([connection]);
  expect(state(after, second.outbox)).toEqual({ kind: "sent" });
  // The saved command is read on the next flush instead of being sent again.
  await second.outbox.flush([connection]);
  expect(runtime.attachmentCalls()).toHaveLength(2);
});

test("a refused attachment is not sent, the draft keeps it, and the composer says the chat cannot take it", async () => {
  const runtime = new FakeSendRuntime();
  runtime.refuses = true;
  const drafts = new DraftStore();
  const { outbox } = outboxFor(drafts, runtime);
  drafts.setAttachment(owner, chat, photo);
  await outbox.send(owner, chat, connection);
  const refused = state(drafts, outbox);
  expect(refused).toEqual({
    kind: "not_sent",
    refused: true,
    attachment: true,
  });
  expect(sendStateText(refused, "whatsapp")).toBe(
    "Not sent. This chat cannot take that file or place.",
  );
  expect(drafts.read(owner, chat).attachment).toEqual(photo);
  expect(drafts.canSend(owner, chat)).toBe(true);
});

test("a stored draft keeps its attachment, and one that is not a file or a place is dropped", () => {
  const key = JSON.stringify([
    owner,
    JSON.stringify(["whatsapp", chat.accountId, null, chat.conversationId]),
  ]);
  const row = (attachment: unknown) => ({
    key,
    body: JSON.stringify({
      text: "",
      revision: 1,
      activeGroupId: null,
      viewRevision: 0,
      attachment,
    }),
  });
  expect(parseStoredDraft(row(photo))?.entry.draft.attachment).toEqual(photo);
  expect(parseStoredDraft(row(place))?.entry.draft.attachment).toEqual(place);
  for (const attachment of [
    { file: { ...photo.file, uri: "https://example.test/a.jpg" } },
    { file: { ...photo.file, kind: "sticker" } },
    { location: { latitudeE6: 91_000_000, longitudeE6: 0 } },
    { location: place.location, file: photo.file },
    {},
  ])
    expect(parseStoredDraft(row(attachment))).toBeNull();
});

function pickers(overrides: r<Partial<Pickers>> = {}): Pickers {
  return {
    photo: async () => null,
    file: async () => null,
    location: async () => null,
    ...overrides,
  };
}

const pickedPhoto: PickedFile = {
  uri: photo.file.uri,
  name: "lunch.jpg",
  kind: "image",
  mime: "image/jpeg",
  size: 2_000_000,
};

test("a picked photo, file or place becomes an attachment, and backing out attaches nothing", async () => {
  expect(
    await attach("photo", pickers({ photo: async () => pickedPhoto })),
  ).toEqual({
    kind: "attached",
    attachment: photo,
  });
  const document: PickedFile = {
    uri: "file:///data/user/0/app/cache/DocumentPicker/Q3%20report.pdf",
    name: "",
    kind: "file",
    mime: "NOT A TYPE",
  };
  // A file with no name takes it from its address, and a type that is not one
  // is left for the runtime to read from the file.
  expect(await attach("file", pickers({ file: async () => document }))).toEqual(
    {
      kind: "attached",
      attachment: {
        file: { kind: "file", uri: document.uri, name: "Q3 report.pdf" },
      },
    },
  );
  expect(
    await attach(
      "location",
      pickers({
        location: async () => ({ latitude: 3.139, longitude: 101.6869 }),
      }),
    ),
  ).toEqual({ kind: "attached", attachment: place });
  for (const choice of ["photo", "file", "location"] as const)
    expect(await attach(choice, pickers())).toEqual({ kind: "cancelled" });
});

test("what cannot be sent is refused when it is picked, with a reason the person can read", async () => {
  const problem = async (
    choice: "photo" | "file" | "location",
    set: Partial<Pickers>,
  ) => {
    const result = await attach(choice, pickers(set));
    if (result.kind !== "problem") throw new Error("Expected a problem");
    return result.problem;
  };
  expect(
    await problem("photo", {
      photo: async () => ({
        ...pickedPhoto,
        size: NATIVE_SEND_ATTACHMENT_MAX_BYTES + 1,
      }),
    }),
  ).toBe("That file is too large to send. The limit is 32 MB.");
  expect(
    await problem("file", {
      file: async () => ({ ...pickedPhoto, uri: "content://media/external/1" }),
    }),
  ).toBe("That file cannot be read from this phone.");
  expect(await problem("location", { location: async () => "denied" })).toBe(
    "Allow location access to send where you are.",
  );
  expect(
    await problem("location", {
      location: async () => ({ latitude: 91, longitude: 0 }),
    }),
  ).toBe("Your location could not be read. Try again.");
  // The bound itself is allowed; a size the picker did not give is left to the runtime.
  expect(
    (
      await attach(
        "photo",
        pickers({
          photo: async () => ({
            ...pickedPhoto,
            size: NATIVE_SEND_ATTACHMENT_MAX_BYTES,
          }),
        }),
      )
    ).kind,
  ).toBe("attached");
  expect(
    (
      await attach(
        "photo",
        pickers({ photo: async () => ({ ...pickedPhoto, size: undefined }) }),
      )
    ).kind,
  ).toBe("attached");
});

test("an attachment is listed by its kind and name", () => {
  expect(draftAttachmentLabel(photo)).toBe("Photo: lunch.jpg");
  expect(draftAttachmentLabel(place)).toBe("Location");
  expect(attachmentLabel({ kind: "file", name: "notes.txt" })).toBe(
    "File: notes.txt",
  );
  expect(attachmentLabel({ kind: "video", name: null })).toBe("Video");
});
