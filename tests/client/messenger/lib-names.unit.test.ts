import { expect, test } from "bun:test";
import {
  chatTitle,
  initials,
  labelMain,
  matchesQuery,
  senderLabel,
  shortName,
} from "../../../packages/client/messenger/src/lib/names";
import {
  NETWORKS,
  networkLabel,
} from "../../../packages/client/messenger/src/lib/network";

test("a chat is called by its title, and by its id when it has none", () => {
  expect(chatTitle({ title: "Tan family", conversationId: "c1" })).toBe(
    "Tan family",
  );
  expect(chatTitle({ title: null, conversationId: "c1" })).toBe("c1");
});

const profile = (fields: r<Record<string, string | null>>) =>
  ({
    userId: "u1",
    name: null,
    businessName: null,
    pushName: null,
    phone: null,
    ...fields,
  }) as never;

test("a person is named as WhatsApp names them: saved name, business, number with the name they set, that name, a short id", () => {
  expect(senderLabel("u1", profile({ name: " Mei " }))).toEqual({
    text: "Mei",
    note: null,
  });
  expect(senderLabel("u1", profile({ businessName: "Bakery" }))).toEqual({
    text: "Bakery",
    note: null,
  });
  expect(
    senderLabel("u1", profile({ phone: "+60 12 345", pushName: "Mei" })),
  ).toEqual({ text: "+60 12 345 ~Mei", note: "~Mei" });
  expect(senderLabel("u1", profile({ phone: "+60 12 345" }))).toEqual({
    text: "+60 12 345",
    note: null,
  });
  expect(senderLabel("u1", profile({ pushName: "Mei" }))).toEqual({
    text: "~Mei",
    note: null,
  });
  expect(senderLabel("u1", undefined)).toEqual({ text: "u1", note: null });
  expect(senderLabel("123456789012345678@s.whatsapp.net", undefined).text).toBe(
    "1234….net",
  );
});

test("the main part of a label is its text without the note", () => {
  expect(labelMain({ text: "+60 12 345 ~Mei", note: "~Mei" })).toBe(
    "+60 12 345",
  );
  expect(labelMain({ text: "Mei", note: null })).toBe("Mei");
});

test("initials are up to two letters of a name, the first and the last word", () => {
  expect(initials("Mei Tan")).toBe("MT");
  expect(initials("mei")).toBe("M");
  expect(initials("Mei Ling Tan")).toBe("MT");
  expect(initials("  ")).toBe("");
  expect(initials("+60 12")).toBe("+");
  expect(initials("陈 小明")).toBe("陈小");
});

test("a short name is the first word of a name", () => {
  expect(shortName("Tan family")).toBe("Tan");
  expect(shortName("  Mei  ")).toBe("Mei");
  expect(shortName("Mum")).toBe("Mum");
});

test("a query finds what contains it in any field, in any case, ignoring the space around it; an empty one finds all", () => {
  expect(matchesQuery("", "Tan family")).toBe(true);
  expect(matchesQuery("   ", "Tan family")).toBe(true);
  expect(matchesQuery(" TAN ", "Tan family", "WhatsApp")).toBe(true);
  expect(matchesQuery("whats", "Tan family", "WhatsApp")).toBe(true);
  expect(matchesQuery("whats", "Tan family")).toBe(false);
  expect(matchesQuery("zzz", "Tan family", "WhatsApp")).toBe(false);
});

test("every network has one label, and the networks are listed in the order lists read them", () => {
  expect(NETWORKS).toEqual(["whatsapp", "facebook_messenger", "instagram"]);
  expect(NETWORKS.map(networkLabel)).toEqual([
    "WhatsApp",
    "Messenger",
    "Instagram",
  ]);
});
