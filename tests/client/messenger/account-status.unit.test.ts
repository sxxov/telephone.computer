import { expect, test } from "bun:test";
import type { LocalConnection } from "@common/contracts/connector";
import {
  NATIVE_ACCOUNT_QUIET_DAYS,
  NATIVE_RATE_LIMIT_BACKOFF_BASE_MS,
  NATIVE_RATE_LIMIT_BACKOFF_MAX_MS,
  NATIVE_SEND_QUEUE_WAIT_MS,
  NATIVE_SEND_SPACING_MS,
} from "@common/contracts/limits";
import {
  ReadAccountStatusRequest,
  ReadAccountStatusResponse,
} from "@common/contracts/native/account";
import {
  accountNotice,
  readAccountStatus,
  recoveredAccounts,
  type AccountState,
} from "../../../packages/client/messenger/src/features/connections/account-status";
import { DraftStore } from "../../../packages/client/messenger/src/data/drafts";
import { Outbox } from "../../../packages/client/messenger/src/features/composer/outbox";
import {
  sendState,
  sendStateText,
} from "../../../packages/client/messenger/src/features/composer/send-state";
import { createNativeBridge } from "../../../packages/client/messenger/src/native/bridge";
import { connection } from "./read-model.support";
import {
  chat,
  commandIds,
  connection as sendConnection,
  FakeSendRuntime,
  owner,
} from "./send.support";

// Platform policy states (C130, M12): the account status as the runtime
// reports it, the line an account row shows, and which accounts recovered.

const now = Date.parse("2026-10-17T09:00:00.000Z");

function status(
  state: AccountState,
  reason: string | null = null,
  retryAt: string | null = null,
): ReadAccountStatusResponse {
  return { state, reason, retryAt };
}

test("an account's state is read by its connection and account", async () => {
  const requests: unknown[] = [];
  const { connectionId, generation } = connection("whatsapp");
  const local: LocalConnection = {
    version: 1,
    network: "whatsapp",
    connectionId,
    generation,
  };
  const read = await readAccountStatus(
    {
      readAccountStatus: async (request) => {
        requests.push(request);
        return status("waiting", "rate_limited", "2026-10-17T09:10:00.000Z");
      },
    },
    local,
    "60123456789",
  );
  expect(read.state).toBe("waiting");
  expect(requests).toEqual([
    { network: "whatsapp", connectionId, generation, accountId: "60123456789" },
  ]);
  expect(ReadAccountStatusRequest.allows(requests[0])).toBe(true);
});

test("the contract takes only the four states and a short code", () => {
  for (const state of [
    "ok",
    "waiting",
    "restricted",
    "needs_primary_phone",
  ] as const)
    expect(ReadAccountStatusResponse.allows(status(state))).toBe(true);
  expect(
    ReadAccountStatusResponse.allows(status("restricted", "temporary_ban_101")),
  ).toBe(true);
  expect(
    ReadAccountStatusResponse.allows({ ...status("ok"), state: "banned" }),
  ).toBe(false);
  // A code is a snake_case word, never prose or content.
  expect(
    ReadAccountStatusResponse.allows(status("restricted", "You were banned")),
  ).toBe(false);
  // A request is strict: an extra field is refused.
  expect(
    ReadAccountStatusRequest.allows({
      ...connection("whatsapp"),
      accountId: "a",
      extra: true,
    }),
  ).toBe(false);
});

test("an account that is fine shows no line", () => {
  expect(accountNotice("whatsapp", undefined, now)).toBeNull();
  expect(accountNotice("whatsapp", status("ok"), now)).toBeNull();
});

test("a rate limit says sends wait and when they resume", () => {
  const retryIn = (minutes: number) =>
    new Date(now + minutes * 60_000).toISOString();
  const waiting = (minutes: number | null) =>
    accountNotice(
      "whatsapp",
      status(
        "waiting",
        "rate_limited",
        minutes === null ? null : retryIn(minutes),
      ),
      now,
    );
  expect(waiting(10)?.text).toBe(
    "WhatsApp asked this phone to slow down. Sending resumes in about 10 minutes; what you send now waits.",
  );
  expect(waiting(10)?.tone).toBe("blocked");
  expect(waiting(0.5)?.text).toContain("resumes shortly");
  expect(waiting(null)?.text).toContain("resumes shortly");
  expect(waiting(150)?.text).toContain("in about 3 hours");
});

test("a ban or a checkpoint says sending and syncing stopped, and what to do", () => {
  const ban = accountNotice(
    "whatsapp",
    status("restricted", "temporary_ban_101"),
    now,
  );
  expect(ban?.tone).toBe("blocked");
  expect(ban?.text).toBe(
    "WhatsApp limited this account for a while. Sending and syncing are paused until WhatsApp lifts it. Open WhatsApp on your phone to see why.",
  );
  const dated = accountNotice(
    "whatsapp",
    status(
      "restricted",
      "temporary_ban_104",
      new Date(now + 6 * 3_600_000).toISOString(),
    ),
    now,
  );
  expect(dated?.text).toContain("should resume in about 6 hours");
  for (const reason of ["meta_checkpoint", "meta_challenge"]) {
    const check = accountNotice(
      "facebook_messenger",
      status("restricted", reason),
      now,
    );
    expect(check?.text).toBe(
      "Messenger wants you to confirm it is you. Sending and syncing are paused. Finish the check in the Messenger app or on its website, then link the account again.",
    );
  }
  expect(
    accountNotice("instagram", status("restricted", "meta_suspended"), now)
      ?.text,
  ).toBe(
    "Instagram suspended this account. Sending and syncing are paused. Check the Instagram app to see why.",
  );
});

test("a quiet account is asked to open WhatsApp on the phone, and still sends", () => {
  const notice = accountNotice(
    "whatsapp",
    status("needs_primary_phone", "quiet_source"),
    now,
  );
  expect(notice).toEqual({
    tone: "warning",
    text: "Open WhatsApp on your phone. This account has not heard from WhatsApp for 12 days, and WhatsApp unlinks other devices after about 14.",
  });
  expect(NATIVE_ACCOUNT_QUIET_DAYS).toBe(12);
});

test("an account recovers when it was held back and is not now", () => {
  const states = (entries: readonly (readonly [string, AccountState])[]) =>
    new Map(entries);
  expect(
    recoveredAccounts(
      states([
        ["a", "waiting"],
        ["b", "restricted"],
        ["c", "ok"],
        ["d", "waiting"],
      ]),
      states([
        ["a", "ok"],
        ["b", "restricted"],
        ["c", "waiting"],
        ["d", "needs_primary_phone"],
      ]),
    ),
  ).toEqual(["a", "d"]);
  // An account first read as fine, or not read before, has nothing to deliver.
  expect(recoveredAccounts(states([]), states([["a", "ok"]]))).toEqual([]);
});

test("the policy limits are human-paced and consistent", () => {
  // A send waits for its turn longer than the spacing, with room behind it.
  expect(NATIVE_SEND_SPACING_MS).toBeGreaterThanOrEqual(3_000);
  expect(NATIVE_SEND_QUEUE_WAIT_MS).toBeGreaterThan(NATIVE_SEND_SPACING_MS * 2);
  // A backoff starts at a minute at least and ends well short of a day.
  expect(NATIVE_RATE_LIMIT_BACKOFF_BASE_MS).toBeGreaterThanOrEqual(60_000);
  expect(NATIVE_RATE_LIMIT_BACKOFF_MAX_MS).toBeGreaterThan(
    NATIVE_RATE_LIMIT_BACKOFF_BASE_MS,
  );
  expect(NATIVE_RATE_LIMIT_BACKOFF_MAX_MS).toBeLessThan(24 * 3_600_000);
  // The quiet warning leaves days before WhatsApp's 14.
  expect(NATIVE_ACCOUNT_QUIET_DAYS).toBeLessThan(14);
});

test("a send that waits says why when the account is held back, and delivers when it is not", async () => {
  const runtime = new FakeSendRuntime();
  runtime.online = false;
  const drafts = new DraftStore();
  const outbox = new Outbox(
    drafts,
    createNativeBridge(runtime.native),
    commandIds().next,
    () => undefined,
  );
  drafts.setText(owner, chat, "later");
  await outbox.send(owner, chat, sendConnection);
  const state = (account?: AccountState) =>
    sendState(drafts.read(owner, chat), outbox.note(owner, chat), account);
  // The runtime answers unavailable for a held account; the account's state
  // says which hold it is, and the draft stays.
  expect(drafts.read(owner, chat).send?.outcome).toBeUndefined();
  expect(state()).toEqual({ kind: "queued", reason: "offline" });
  expect(state("ok")).toEqual({ kind: "queued", reason: "offline" });
  expect(state("needs_primary_phone")).toEqual({
    kind: "queued",
    reason: "offline",
  });
  expect(state("waiting")).toEqual({ kind: "queued", reason: "slowed" });
  expect(state("restricted")).toEqual({ kind: "queued", reason: "restricted" });
  expect(sendStateText({ kind: "queued", reason: "slowed" }, "whatsapp")).toBe(
    "WhatsApp asked this phone to slow down. It sends when the wait ends.",
  );
  expect(
    sendStateText({ kind: "queued", reason: "restricted" }, "whatsapp"),
  ).toBe("WhatsApp limited this account. It sends when WhatsApp lifts it.");
  // Delivered again once the account is not held, under its own command id.
  runtime.online = true;
  await outbox.deliver(owner, chat, sendConnection);
  expect(state("ok")).toEqual({ kind: "sent" });
  expect(runtime.sentIds()).toHaveLength(2);
});
