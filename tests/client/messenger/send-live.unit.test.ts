import { expect, test } from "bun:test";
import { DraftStore } from "../../../packages/client/messenger/src/data/drafts";
import { composerNotices } from "../../../packages/client/messenger/src/features/composer/notices";
import { Outbox } from "../../../packages/client/messenger/src/features/composer/outbox";
import {
  inFlight,
  sendState,
  type SendState,
} from "../../../packages/client/messenger/src/features/composer/send-state";
import { createNativeBridge } from "../../../packages/client/messenger/src/native/bridge";
import {
  chat,
  commandIds,
  connection,
  FakeSendRuntime,
  owner,
} from "./send.support";

const NOW = "2026-10-29T05:30:00.000Z";

function setup() {
  const runtime = new FakeSendRuntime();
  const drafts = new DraftStore();
  const outbox = new Outbox(
    drafts,
    createNativeBridge(runtime.native),
    commandIds().next,
    () => undefined,
    () => NOW,
  );
  return { runtime, drafts, outbox };
}

test("a send is a bubble and a clear field from the tap, before the runtime answers, and the same row once it has", async () => {
  const { runtime, drafts, outbox } = setup();
  const release = runtime.hold();
  drafts.setText(owner, chat, "Lunch at one?");
  const sending = outbox.send(owner, chat, connection);
  await runtime.untilCalls(1);

  // The runtime has not answered: the bubble is the tap's, on its way, and the field shows nothing.
  const pending = outbox.live(owner, chat);
  expect(pending?.entry).toMatchObject({
    commandId: "command-1",
    status: "queued",
    text: "Lunch at one?",
    submittedAt: NOW,
  });
  expect(inFlight(drafts.read(owner, chat))).toBe(true);
  // Its text stays in the draft for a failure to give back.
  expect(drafts.read(owner, chat).text).toBe("Lunch at one?");

  release();
  await sending;
  const saved = outbox.live(owner, chat);
  expect(saved?.entry).toMatchObject({
    commandId: "command-1",
    status: "source_confirmed",
  });
  expect(inFlight(drafts.read(owner, chat))).toBe(false);
  expect(drafts.read(owner, chat).text).toBe("");
});

test("a send that cannot go yet keeps its bubble on its way, and the notice waits until the wait has held", async () => {
  const { runtime, drafts, outbox } = setup();
  runtime.online = false;
  drafts.setText(owner, chat, "later");
  await outbox.send(owner, chat, connection);
  expect(outbox.live(owner, chat)?.entry.status).toBe("queued");
  expect(inFlight(drafts.read(owner, chat))).toBe(true);
  const state = sendState(drafts.read(owner, chat), outbox.note(owner, chat));
  expect(state).toEqual({ kind: "queued", reason: "offline" });
  const model = (queuedHeld: boolean, state: r<SendState>) =>
    ({
      network: "whatsapp",
      state,
      queuedHeld,
      replyProblem: null,
      attachProblem: null,
    }) as unknown as Parameters<typeof composerNotices>[0];
  expect(composerNotices(model(false, state))).toEqual([]);
  expect(composerNotices(model(true, state)).map((n) => n.key)).toEqual([
    "queued",
  ]);
  // The moment a send is handed over is "queued" too: that is its bubble's clock, never a notice (the notice is the held wait's alone).
  expect(
    composerNotices(model(false, { kind: "queued", reason: "waiting" })),
  ).toEqual([]);
  // A notice that came up stays up past the send's own end: told by the hook, not by the state.
  expect(
    composerNotices(model(true, { kind: "sent" })).map((n) => n.key),
  ).toEqual(["queued"]);
});
