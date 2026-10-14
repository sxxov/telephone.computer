import { afterEach, expect, test } from "bun:test";
import { NATIVE_PROFILE_REFS_MAX } from "@common/contracts/limits";
import type {
  Profile,
  ReadTimelineResponse,
  TimelineEvent,
} from "@common/contracts/native/read-model";
import {
  labelMain,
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
  return {
    userId,
    name: null,
    businessName: null,
    pushName: null,
    phone: null,
    avatar: null,
    ...overrides,
  };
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
    fake.profiles.set(ref, profile(ref, { name: `Name ${ref}` }));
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
  expect(senders.get("lid-000")?.name).toBe("Name lid-000");
  expect(senders.has("lid-149")).toBe(false);
  // The same set is read from the cache, not the phone.
  await harness.client().fetchQuery(profilesQuery(readModel, whatsapp, refs));
  expect(fake.callsFor("getProfiles")).toHaveLength(2);
});

test("a sender is named the way WhatsApp names people (C122)", () => {
  const id = "lid-201000000001";
  const label = (fields: r<Partial<Profile>>) =>
    senderLabel(id, profile(id, fields));
  const phone = "+60 12-345 6789";
  // The name the user saved, alone.
  expect(
    label({
      name: "Aisha Rahman",
      pushName: "Aisha",
      businessName: "Lychee",
      phone,
    }),
  ).toEqual({ text: "Aisha Rahman", note: null });
  // A business's name.
  expect(
    label({ businessName: "Lychee Studio", pushName: "Lee", phone }),
  ).toEqual({ text: "Lychee Studio", note: null });
  // The number, with "~" and the name the person set as a lighter note.
  expect(label({ name: "  ", pushName: " Aisha ", phone })).toEqual({
    text: "+60 12-345 6789 ~Aisha",
    note: "~Aisha",
  });
  expect(labelMain(label({ pushName: "Aisha", phone }))).toBe(phone);
  expect(label({ phone })).toEqual({ text: phone, note: null });
  // A hidden number: the "~" name alone.
  expect(label({ pushName: "Mei" })).toEqual({ text: "~Mei", note: null });
  // Nothing known: a short id; a short id is already short.
  expect(label({})).toEqual({ text: "lid-…0001", note: null });
  expect(senderLabel(id, undefined).text).toBe("lid-…0001");
  expect(senderLabel("peer", undefined).text).toBe("peer");
});
