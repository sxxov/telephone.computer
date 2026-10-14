import { afterEach, expect, test } from "bun:test";
import { NATIVE_PROFILE_REFS_MAX } from "@common/contracts/limits";
import type {
  Profile,
  ReadTimelineResponse,
  TimelineEvent,
} from "@common/contracts/native/read-model";
import {
  profilesBySender,
  senderLabel,
  senderRefs,
} from "../../../packages/client/messenger/src/features/conversation/senders";
import { profilesQuery } from "../../../packages/client/messenger/src/native/queries";
import { createReadModel } from "../../../packages/client/messenger/src/native/read-model";
import { queryHarness } from "./query.support";
import {
  FakeDevice,
  chatKeyOf,
  connection,
  message,
} from "./read-model.support";

const whatsapp = connection("whatsapp");
const harness = queryHarness();

afterEach(() => harness.reset());

function page(events: readonly TimelineEvent[]): ReadTimelineResponse {
  return { chatKey: chatKeyOf(1), events: [...events], nextBeforeSeq: null };
}

/** Messages from the given senders, one each, from sequence `first` on. */
function from(senders: readonly string[], first = 1): TimelineEvent[] {
  return senders.map((senderId: string, index: number) =>
    message(first + index, { senderId }),
  );
}

const named = (count: number) =>
  Array.from(
    { length: count },
    (_unused: unknown, index: number) =>
      `lid-${String(index).padStart(3, "0")}`,
  );

function profile(userId: string, overrides: r<Partial<Profile>> = {}): Profile {
  return { userId, displayName: null, phone: null, avatar: null, ...overrides };
}

test("the loaded pages' senders are read as one sorted set without repeats", () => {
  expect(
    senderRefs([
      page(from(["lid-2", "lid-1", "lid-2", "account"])),
      page(from(["account", "lid-3"], 10)),
      page([]),
    ]),
  ).toEqual(["account", "lid-1", "lid-2", "lid-3"]);
});

test("a set of senders is read a native page of refs at a time, once, without unknown senders", async () => {
  const fake = new FakeDevice();
  fake.open.set("whatsapp", whatsapp);
  const refs = named(150);
  for (const ref of refs.slice(0, 149))
    fake.profiles.set(ref, profile(ref, { displayName: `Name ${ref}` }));
  const readModel = createReadModel(fake.native);
  const read = (await harness
    .client()
    .fetchQuery(profilesQuery(readModel, whatsapp, refs))) as Profile[];

  const calls = fake.callsFor("getProfiles");
  expect(calls.map((call) => call.request.refs)).toEqual([
    refs.slice(0, NATIVE_PROFILE_REFS_MAX),
    refs.slice(NATIVE_PROFILE_REFS_MAX),
  ]);
  const senders = profilesBySender(read);
  expect(senders.size).toBe(149);
  expect(senders.get("lid-000")?.displayName).toBe("Name lid-000");
  expect(senders.has("lid-149")).toBe(false);
  // The same set is read from the cache, not the phone.
  await harness.client().fetchQuery(profilesQuery(readModel, whatsapp, refs));
  expect(fake.callsFor("getProfiles")).toHaveLength(2);
});

test("a sender shows their name, else their number, else a short id", () => {
  const known = profile("lid-201000000001", {
    displayName: "Aisha Rahman",
    phone: "+60123456789",
  });
  expect(senderLabel("lid-201000000001", known)).toBe("Aisha Rahman");
  expect(senderLabel("lid-201000000001", { ...known, displayName: "  " })).toBe(
    "+60123456789",
  );
  expect(senderLabel("lid-201000000001", profile("lid-201000000001"))).toBe(
    "lid-…0001",
  );
  expect(senderLabel("lid-201000000001", undefined)).toBe("lid-…0001");
  // A short id is already short.
  expect(senderLabel("peer", undefined)).toBe("peer");
});
